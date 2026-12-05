// Starts a swarm service: the provider server, answering with research() and buying the work from a member
// service through the operator's own AgentAccount (the same account its buyers pay).
//
//   cd agents && node src/swarm/main.ts <agent> <service> <member service name>
//   e.g.  node src/swarm/main.ts bob research llama-3b.alice.queue.eth
//
// It takes queue-voucher and, when the facilitator runs, Hedera `exact`. It starts at the price in ENS (where an
// earlier run may have moved it) and re-prices itself with demand (pricing.ts), writing ENS with bob's record key.
//
// Options (environment): UPSTREAM_DEPOSIT (USDC units per channel to the member, default 200000 = 0.2 USDC),
// SEPOLIA_RPC_URL, FACILITATOR_URL, REPRICE=off to hold the price still.
//
// bob pays his own gas: every 10 minutes the relayer collects what bob's transactions cost it (and the
// facilitator's fees for his `exact` sales) from bob's USDC allowance (relayer/gas.ts). Set it once with
// `make gas-allowance`.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Hex } from 'viem';
import { hederaTestnet } from 'viem/chains';

import { BuyerClient } from '../buyer/client.ts';
import { ensReaders, lookupService } from '../buyer/lookup.ts';
import { accountPayer, ensureChannel } from '../buyer/open.ts';
import { pqSigner, TabBook } from '../buyer/tab.ts';
import { sepoliaClient } from '../ens/hederaAddress.ts';
import { privateKeyToAccount } from 'viem/accounts';

import { loadFacilitatorKey, loadRecordKey, loadRelayerKey } from '../keys.ts';
import { collect } from '../relayer/gas.ts';
import { ESCROW } from '../provider/chain.ts';
import { CLOSE_MARGIN_SECONDS } from '../provider/channels.ts';
import { exactTerms, hcsPublisher, loadService, serve } from '../provider/main.ts';
import { parsePrice } from '../provider/price.ts';
import { hederaClients, USDC } from '../relayer/relay.ts';
import { stepOf } from './pricing.ts';
import { ensPriceWriter, Repricer } from './reprice.ts';
import { saleMessage, swarmHash, swarmInfer, type Member, type Work } from './research.ts';

/** Enough room on a member channel for one research job's calls (5 holds of ≤ ~1,500 tokens). */
const JOB_ROOM = 20_000n;

/** One sale. `tx` is the Hedera transaction that paid, for an `exact` sale. */
export type Sale = { at: string; channelId: string; receipt: Hex; revenue: string; cost: string; bought: Hex[]; tx?: string; payer?: string };

/** How often the swarm checks its price even without sales (so a quiet hour can bring it down). */
const REPRICE_EVERY_MS = 5 * 60_000;

/** How often bob's gas debts are collected. */
const COLLECT_EVERY_MS = 10 * 60_000;

/**
 * How long a channel to a member stays open. Opening one costs bob ~3 HBAR of gas (a PQ-signed call), so a week-long
 * channel spreads that over a week of questions instead of a day's.
 */
const UPSTREAM_DURATION = 7n * 86_400n;

export function salesFile(label: string): string {
  return fileURLToPath(new URL(`../../.keys/swarm-${label}.json`, import.meta.url));
}

export function loadSales(label: string): Sale[] {
  const f = salesFile(label);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).sales : [];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [agent, label, memberName] = process.argv.slice(2);
  if (!agent || !label || !memberName) throw new Error('usage: node src/swarm/main.ts <agent> <service> <member service name>');
  const deposit = BigInt(process.env.UPSTREAM_DEPOSIT ?? 200_000);

  const s = await loadService(agent, label);
  const sepoliaRpc = process.env.SEPOLIA_RPC_URL;
  const sepolia = sepoliaClient(sepoliaRpc);
  const readers = ensReaders(sepolia);

  // The price buyers see is the one in ENS: start there.
  const ensPrice = await readers.text(s.name, 'queue.price');
  if (ensPrice && ensPrice !== s.svc.price) {
    console.log(`${s.name}: ENS says ${ensPrice} (the registration file says ${s.svc.price}); charging ENS's`);
    s.svc.price = ensPrice;
  }
  if (parsePrice(s.svc.price).per !== 'call') throw new Error(`${s.name} must be priced per call, not "${s.svc.price}"`);

  // bob as a buyer: his AgentAccount (the payee of his own service) pays the member.
  const info = await lookupService(memberName, readers);
  const { publicClient, wallet: relayer } = hederaClients(loadRelayerKey());
  const payer = accountPayer(publicClient, relayer, s.keys, s.payee);
  const book = TabBook.at(new URL(`../../.keys/buyer-${agent}.json`, import.meta.url));
  const client = new BuyerClient(info, { escrow: ESCROW, chainId: BigInt(hederaTestnet.id), usdc: USDC }, book, pqSigner(s.keys.secretKey));
  const channel = () =>
    ensureChannel(book, {
      publicClient, payer, escrow: ESCROW, info, deposit, duration: UPSTREAM_DURATION, allowance: 5_000_000n,
      margin: CLOSE_MARGIN_SECONDS + 600, need: JOB_ROOM, log: (l) => console.log(`  [${info.name}] ${l}`),
    });
  const [first] = await channel();
  console.log(`buying from ${info.name} (${info.priceText}) on channel ${first}`);

  const member: Member = {
    name: info.name,
    ask: async (body) => {
      const [id] = await channel();
      const r = await client.call(id, body);
      return { output: r.output, charged: r.charged, tokens: r.tokens, digest: r.receipt.digest };
    },
  };

  const work = new Map<Hex, Work>();
  const queue = { waiting: 0 };
  const sales = loadSales(label);
  const post = await hcsPublisher(label, s.name, s.svc.hcsTopic);
  const exact = await exactTerms(s.payee);
  let repricer: Repricer | undefined;

  const service = serve(s, label, swarmInfer({ planner: member, worker: member, writer: member }, work, queue), swarmHash([info.name]), (receipt, digest, charged, paid) => {
    const w = work.get(receipt.requestHash);
    if (!w) return;
    work.delete(receipt.requestHash);
    sales.push({
      at: new Date().toISOString(), channelId: receipt.channelId.toString(), receipt: digest, revenue: charged.toString(), cost: w.cost.toString(),
      bought: w.steps.map((x) => x.digest), ...(paid ? { tx: paid.transaction, payer: paid.payer } : {}),
    });
    mkdirSync(new URL('../../.keys/', import.meta.url), { recursive: true, mode: 0o700 });
    writeFileSync(salesFile(label), JSON.stringify({ sales }, null, 2) + '\n', { mode: 0o600 });
    const how = paid ? `exact from ${paid.payer} (${paid.transaction})` : `channel ${receipt.channelId}`;
    console.log(`  sale, ${how}: revenue ${charged}, cost ${w.cost} (${w.steps.length} calls to ${info.name}), margin ${charged - w.cost}`);
    post(saleMessage(s.name, receipt, digest, charged, w, paid));
    void repricer?.check();
  }, exact);

  // bob's gas, paid back in USDC from his allowance.
  const relayerAddress = privateKeyToAccount(loadRelayerKey()).address;
  const to = { relayer: relayerAddress, facilitator: privateKeyToAccount(loadFacilitatorKey()).address };
  let collecting = false;
  const collectGas = async () => {
    if (collecting) return;
    collecting = true;
    try {
      await collect({ publicClient, relayer, account: s.payee, to, post, service: s.name, log: (l) => console.log(`  [gas]${l}`) });
    } catch (err) {
      console.log(`  [gas] collection failed: ${(err as Error).message.split('\n')[0]}`);
    } finally {
      collecting = false;
    }
  };
  setInterval(() => void collectGas(), COLLECT_EVERY_MS).unref();
  console.log(`  gas: bob pays the relayer ${relayerAddress} back in USDC every 10 min (needs make gas-allowance once)`);

  if (process.env.REPRICE === 'off') {
    console.log('  re-pricing off: the price stays as it is');
  } else if (!sepoliaRpc) {
    console.warn('  re-pricing off: set SEPOLIA_RPC_URL so bob\'s record key can write ENS');
  } else {
    const operator = s.name.split('.')[1];
    const write = await ensPriceWriter(sepolia, sepoliaRpc, loadRecordKey(agent), operator, label);
    const demand = () => ({ waiting: queue.waiting, sales: sales.map((x) => ({ at: Date.parse(x.at), cost: BigInt(x.cost) })) });
    // A restart counts as a change, so the price holds still for the first 10 minutes.
    repricer = new Repricer(service, demand, write, post, { changedAt: Date.now() });
    setInterval(() => void repricer!.check(), REPRICE_EVERY_MS).unref();
    console.log(`  re-pricing with demand, step ${stepOf(service.price.units) + 1} of 4, from ${service.priceText}`);
  }
}

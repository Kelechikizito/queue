// Starts a swarm service: the provider server, answering with research() and buying the work from a member
// service through the operator's own AgentAccount (the same account its buyers pay).
//
//   cd agents && node src/swarm/main.ts <agent> <service> <member service name>
//   e.g.  node src/swarm/main.ts bob research llama-3b.alice.queue.eth
//
// Options (environment): UPSTREAM_DEPOSIT (USDC units per channel to the member, default 200000 = 0.2 USDC),
// SEPOLIA_RPC_URL.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Hex } from 'viem';
import { hederaTestnet } from 'viem/chains';

import { BuyerClient } from '../buyer/client.ts';
import { ensReaders, lookupService } from '../buyer/lookup.ts';
import { accountPayer, ensureChannel } from '../buyer/open.ts';
import { pqSigner, TabBook } from '../buyer/tab.ts';
import { sepoliaClient } from '../ens/hederaAddress.ts';
import { loadRelayerKey } from '../keys.ts';
import { ESCROW } from '../provider/chain.ts';
import { CLOSE_MARGIN_SECONDS } from '../provider/channels.ts';
import { hcsPublisher, loadService, serve } from '../provider/main.ts';
import { parsePrice } from '../provider/price.ts';
import { hederaClients, USDC } from '../relayer/relay.ts';
import { saleMessage, swarmHash, swarmInfer, type Member, type Work } from './research.ts';

/** Enough room on a member channel for one research job's calls (5 holds of ≤ ~1,500 tokens). */
const JOB_ROOM = 20_000n;

export type Sale = { at: string; channelId: string; receipt: Hex; revenue: string; cost: string; bought: Hex[] };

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
  const price = parsePrice(s.svc.price);
  if (price.per !== 'call') throw new Error(`${s.name} must be priced per call, not "${s.svc.price}"`);

  // bob as a buyer: his AgentAccount (the payee of his own service) pays the member.
  const info = await lookupService(memberName, ensReaders(sepoliaClient(process.env.SEPOLIA_RPC_URL)));
  const { publicClient, wallet: relayer } = hederaClients(loadRelayerKey());
  const payer = accountPayer(publicClient, relayer, s.keys, s.payee);
  const book = TabBook.at(new URL(`../../.keys/buyer-${agent}.json`, import.meta.url));
  const client = new BuyerClient(info, { escrow: ESCROW, chainId: BigInt(hederaTestnet.id), usdc: USDC }, book, pqSigner(s.keys.secretKey));
  const channel = () =>
    ensureChannel(book, {
      publicClient, payer, escrow: ESCROW, info, deposit, duration: 86_400n, allowance: 5_000_000n,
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
  const sales = loadSales(label);
  const post = await hcsPublisher(label, s.name, s.svc.hcsTopic);
  serve(s, label, swarmInfer({ planner: member, worker: member, writer: member }, work), swarmHash([info.name]), (receipt, digest) => {
    const w = work.get(receipt.requestHash);
    if (!w) return;
    work.delete(receipt.requestHash);
    sales.push({ at: new Date().toISOString(), channelId: receipt.channelId.toString(), receipt: digest, revenue: price.units.toString(), cost: w.cost.toString(), bought: w.steps.map((x) => x.digest) });
    mkdirSync(new URL('../../.keys/', import.meta.url), { recursive: true, mode: 0o700 });
    writeFileSync(salesFile(label), JSON.stringify({ sales }, null, 2) + '\n', { mode: 0o600 });
    console.log(`  sale on channel ${receipt.channelId}: revenue ${price.units}, cost ${w.cost} (${w.steps.length} calls to ${info.name}), margin ${price.units - w.cost}`);
    post(saleMessage(s.name, receipt, digest, price.units, w));
  });
}

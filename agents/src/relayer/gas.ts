// An agent pays its own gas. Queue's relayer and facilitator pay Hedera's fees up front, in HBAR, and meter them
// (meter.ts). The agent earns USDC, so it pays them back in USDC at the network's own HBAR price (the mirror node's
// exchange rate, which Hedera also uses for its fees).
//
// How the money moves, cheaply: the agent's AgentAccount approves the relayer once, for a capped USDC allowance
// (one PQ-signed call, allowGas.ts). After that the relayer collects what's owed with an ordinary ERC-20
// `transferFrom`: one ECDSA transaction (~0.05 HBAR), no PQ checks. Paying back with the agent's own relayed
// `transfer` would cost ~3 HBAR each time, more than most debts. The cap bounds what the relayer could ever take;
// the agent can lower it to 0 at any time. Each collection is one line on the agent's HCS topic, so the agent's
// books show gas next to inference.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { erc20Abi, type Address, type Hash, type PublicClient, type WalletClient } from 'viem';
import { hederaTestnet } from 'viem/chains';

import { MIRROR } from '../provider/hcs.ts';
import { meterReceipt, readMeter, type GasLine, type Payer } from './meter.ts';
import { GAS_PAD_DEN, GAS_PAD_NUM, USDC } from './relay.ts';

/** What one HBAR is worth, as the mirror node gives it: `cents` US cents per `hbars` HBAR. */
export type Rate = { cents: number; hbars: number };

/** Below this (0.01 USDC) a debt waits: collecting costs ~0.05 HBAR (~0.002 USDC) itself. */
export const MIN_COLLECT = 10_000n;

/** USDC units (6 decimals, 1 USDC = 1 USD) for `tinybar`, rounded up. */
export function usdcFor(tinybar: bigint, rate: Rate): bigint {
  const num = tinybar * BigInt(rate.cents);
  const den = BigInt(rate.hbars) * 10_000n;
  return (num + den - 1n) / den;
}

export type Collection = {
  at: string;
  account: Address;
  payer: Payer;
  /** The metered transactions this collection paid for. */
  txs: string[];
  tinybar: string;
  usdc: string;
  rate: Rate;
  /** The transferFrom that collected it. */
  tx: Hash;
};

export const COLLECTED_FILE = fileURLToPath(new URL('../../.keys/gas-collected.jsonl', import.meta.url));

export function readCollections(file = COLLECTED_FILE): Collection[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Collection);
}

/** What `account` owes each payer: the metered transactions no collection has paid for yet. */
export function owed(account: Address, lines: GasLine[], collections: Collection[]): Record<Payer, { tinybar: bigint; txs: string[] }> {
  const paid = new Set(collections.filter((c) => c.account === account.toLowerCase()).flatMap((c) => c.txs));
  const out: Record<Payer, { tinybar: bigint; txs: string[] }> = { relayer: { tinybar: 0n, txs: [] }, facilitator: { tinybar: 0n, txs: [] } };
  for (const l of lines) {
    if (l.account !== account.toLowerCase() || paid.has(l.tx)) continue;
    out[l.payer].tinybar += BigInt(l.tinybar);
    out[l.payer].txs.push(l.tx);
  }
  return out;
}

/** The network's current HBAR price. */
export async function currentRate(): Promise<Rate> {
  const r = (await (await fetch(`${MIRROR}/api/v1/network/exchangerate`)).json()) as { current_rate: { cent_equivalent: number; hbar_equivalent: number } };
  return { cents: r.current_rate.cent_equivalent, hbars: r.current_rate.hbar_equivalent };
}

/**
 * Collects what `account` owes, per payer, if it's at least `min` USDC units and the allowance covers it.
 * `to` is where each payer is paid back (the relayer's and the facilitator's own accounts).
 * Returns the collections made; each is appended to the collections file.
 */
export async function collect(
  opts: {
    publicClient: PublicClient;
    relayer: WalletClient;
    account: Address;
    to: Record<Payer, Address>;
    min?: bigint;
    rate?: Rate;
    post?: (line: string) => void;
    service?: string;
    log?: (line: string) => void;
    file?: string;
  },
): Promise<Collection[]> {
  const log = opts.log ?? console.log;
  const min = opts.min ?? MIN_COLLECT;
  const debts = owed(opts.account, readMeter(), readCollections(opts.file));
  const rate = opts.rate ?? (await currentRate());
  const spender = opts.relayer.account!.address;
  let allowance = await opts.publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'allowance', args: [opts.account, spender] });

  const done: Collection[] = [];
  for (const payer of ['relayer', 'facilitator'] as Payer[]) {
    const { tinybar, txs } = debts[payer];
    const usdc = usdcFor(tinybar, rate);
    if (usdc === 0n) continue;
    if (usdc < min) {
      log(`  ${payer}: owed ${fmtHbar(tinybar)} HBAR = ${fmtUsdc(usdc)} USDC, under the ${fmtUsdc(min)} minimum: waits`);
      continue;
    }
    if (usdc > allowance) {
      log(`  ${payer}: owed ${fmtUsdc(usdc)} USDC but the allowance left is ${fmtUsdc(allowance)}: raise it (make gas-allowance)`);
      continue;
    }
    const args = [opts.account, opts.to[payer], usdc] as const;
    const estimate = await opts.publicClient.estimateContractGas({ address: USDC, abi: erc20Abi, functionName: 'transferFrom', args, account: opts.relayer.account! });
    const gas = (estimate * GAS_PAD_NUM) / GAS_PAD_DEN;
    const tx = await opts.relayer.writeContract({ address: USDC, abi: erc20Abi, functionName: 'transferFrom', args, account: opts.relayer.account!, chain: hederaTestnet, gas });
    const receipt = await opts.publicClient.waitForTransactionReceipt({ hash: tx, timeout: 120_000 });
    // Collecting costs gas too; it goes on the next bill.
    meterReceipt(opts.account, 'gas collection', tx, receipt, gas);
    if (receipt.status !== 'success') throw new Error(`transferFrom reverted: ${tx}`);
    allowance -= usdc;

    const c: Collection = { at: new Date().toISOString(), account: opts.account.toLowerCase() as Address, payer, txs, tinybar: tinybar.toString(), usdc: usdc.toString(), rate, tx };
    mkdirSync(fileURLToPath(new URL('../../.keys/', import.meta.url)), { recursive: true, mode: 0o700 });
    appendFileSync(opts.file ?? COLLECTED_FILE, JSON.stringify(c) + '\n', { mode: 0o600 });
    done.push(c);
    log(`  ${payer}: collected ${fmtUsdc(usdc)} USDC for ${fmtHbar(tinybar)} HBAR (${txs.length} txs, 1 HBAR = $${(rate.cents / rate.hbars / 100).toFixed(4)}): ${tx}`);
    opts.post?.(JSON.stringify({ v: 1, service: opts.service, gas: { payer, hbar: fmtHbar(tinybar), usdc: usdc.toString(), txs: txs.length, tx } }));
  }
  return done;
}

export const fmtUsdc = (u: bigint) => (Number(u) / 1e6).toFixed(6);
export const fmtHbar = (t: bigint) => (Number(t) / 1e8).toFixed(4);

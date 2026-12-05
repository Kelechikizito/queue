// bob's ledger, read from his HCS topic on the public mirror node. The swarm posts one line per event:
//   a sale      { service, receipt, revenue, cost, bought: [...], paid?: { scheme, payer, tx } }
//   a re-price  { service, reprice: { from, to, reason, ens } }
//   gas paid    { service, gas: { payer, hbar, usdc, txs, tx } }   (bob paying back the relayer or facilitator)
// HCS orders and timestamps every line, so bob can't rewrite his own books.

import { cacheLife } from 'next/cache';

import { MIRROR } from './queue/chain';

export type LedgerLine =
  | { kind: 'sale'; seq: number; at: string; revenue: number; cost: number; bought: number; receipt: string; channel: string; paidTx: string | null; payer: string | null }
  | { kind: 'reprice'; seq: number; at: string; from: string; to: string; reason: string; ensTx: string }
  | { kind: 'gas'; seq: number; at: string; payer: string; hbar: string; usdc: number; tx: string };

export type Ledger = {
  topic: string;
  lines: LedgerLine[];
  /** USDC units. */
  revenue: number;
  cost: number;
  gas: number;
  margin: number;
  sales: number;
};

type MirrorMessage = { sequence_number: number; consensus_timestamp: string; message: string };

/** One HCS line, as the swarm writes it (agents/src/swarm). */
type RawLine = {
  revenue?: string;
  cost?: string;
  bought?: unknown[];
  receipt?: string;
  channelId?: string;
  paid?: { tx?: string; payer?: string };
  reprice?: { from: string; to: string; reason: string; ens: string };
  gas?: { payer: string; hbar: string; usdc: string; tx: string };
};

export async function readLedger(topic: string): Promise<Ledger> {
  'use cache';
  cacheLife('minutes');

  const messages: MirrorMessage[] = [];
  let next: string | null = `/api/v1/topics/${topic}/messages?limit=100&order=asc`;
  while (next) {
    const res = await fetch(`${MIRROR}${next}`);
    if (!res.ok) throw new Error(`mirror node: ${res.status}`);
    const page = (await res.json()) as { messages: MirrorMessage[]; links: { next: string | null } };
    messages.push(...page.messages);
    next = page.links.next;
  }

  const lines: LedgerLine[] = [];
  for (const m of messages) {
    let j: RawLine;
    try {
      j = JSON.parse(Buffer.from(m.message, 'base64').toString('utf8'));
    } catch {
      continue;
    }
    const at = new Date(Number(m.consensus_timestamp.split('.')[0]) * 1000).toISOString();
    const seq = m.sequence_number;
    if (j.revenue !== undefined) {
      lines.push({
        kind: 'sale',
        seq,
        at,
        revenue: Number(j.revenue),
        cost: Number(j.cost),
        bought: Array.isArray(j.bought) ? j.bought.length : 0,
        receipt: String(j.receipt),
        channel: String(j.channelId),
        paidTx: j.paid?.tx ?? null,
        payer: j.paid?.payer ?? null,
      });
    } else if (j.reprice) {
      lines.push({ kind: 'reprice', seq, at, from: j.reprice.from, to: j.reprice.to, reason: j.reprice.reason, ensTx: j.reprice.ens });
    } else if (j.gas) {
      lines.push({ kind: 'gas', seq, at, payer: j.gas.payer, hbar: j.gas.hbar, usdc: Number(j.gas.usdc), tx: j.gas.tx });
    }
  }

  const sales = lines.filter((l) => l.kind === 'sale');
  const revenue = sales.reduce((n, l) => n + l.revenue, 0);
  const cost = sales.reduce((n, l) => n + l.cost, 0);
  const gas = lines.reduce((n, l) => n + (l.kind === 'gas' ? l.usdc : 0), 0);
  return { topic, lines, revenue, cost, gas, margin: revenue - cost - gas, sales: sales.length };
}

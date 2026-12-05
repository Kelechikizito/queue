// What keeps the demo wallet from being drained: a few questions per visitor per hour, a cap per day, a floor under
// the wallet's balance, and at most two runs at once. Kept in the server's memory: a restart forgets the counts,
// and the daily cap and the balance floor still hold the line.

import 'server-only';

import { MIRROR, USDC_TOKEN_ID } from '../queue/chain';

export const PER_VISITOR_PER_HOUR = 3;
export const PER_DAY = 40;
export const MAX_RUNNING = 2;
export const MAX_QUESTION = 500;
/** Stop below 0.05 USDC (5 questions) or 2 HBAR. */
const MIN_USDC = 50_000;
const MIN_TINYBAR = 200_000_000;

const visits = new Map<string, number[]>();
let day = '';
let today = 0;
let running = 0;

/** Why this visitor can't ask now, or null. Counts the question if it may go ahead; call `done` after. */
export function admit(visitor: string, now = Date.now()): string | null {
  const d = new Date(now).toISOString().slice(0, 10);
  if (d !== day) {
    day = d;
    today = 0;
  }
  if (running >= MAX_RUNNING) return 'Two demo questions are already running. Try again in a minute.';
  if (today >= PER_DAY) return `The demo wallet has paid for ${PER_DAY} questions today, its daily limit. Pay from your own account with the quickstart, or come back tomorrow.`;
  const recent = (visits.get(visitor) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PER_VISITOR_PER_HOUR) {
    const wait = Math.ceil((3_600_000 - (now - recent[0])) / 60_000);
    return `You've asked ${PER_VISITOR_PER_HOUR} questions this hour, the demo's limit per visitor. Try again in ${wait} min.`;
  }
  recent.push(now);
  visits.set(visitor, recent);
  today++;
  running++;
  return null;
}

/** A wallet's own payment: no daily cap (the visitor pays), but the same two-at-once limit on bob's swarm. */
export const OWN_PER_VISITOR_PER_HOUR = 10;
const ownVisits = new Map<string, number[]>();

export function admitOwn(visitor: string, now = Date.now()): string | null {
  if (running >= MAX_RUNNING) return 'Two questions are already running. Try again in a minute.';
  const recent = (ownVisits.get(visitor) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= OWN_PER_VISITOR_PER_HOUR) return `You've asked ${OWN_PER_VISITOR_PER_HOUR} questions this hour. Try again later.`;
  recent.push(now);
  ownVisits.set(visitor, recent);
  running++;
  return null;
}

export function done(): void {
  running = Math.max(0, running - 1);
}

/** The demo wallet's HBAR and USDC, from the mirror node. */
export async function walletBalance(accountId: string): Promise<{ tinybar: number; usdc: number }> {
  const res = await fetch(`${MIRROR}/api/v1/accounts/${accountId}`);
  if (!res.ok) throw new Error(`mirror node: ${res.status}`);
  const j = (await res.json()) as { balance: { balance: number; tokens: { token_id: string; balance: number }[] } };
  return { tinybar: j.balance.balance, usdc: j.balance.tokens.find((t) => t.token_id === USDC_TOKEN_ID)?.balance ?? 0 };
}

export function lowBalance(b: { tinybar: number; usdc: number }): string | null {
  if (b.usdc < MIN_USDC) return 'The demo wallet is nearly out of USDC. Pay from your own account with the quickstart.';
  if (b.tinybar < MIN_TINYBAR) return 'The demo wallet is nearly out of HBAR for fees. Pay from your own account with the quickstart.';
  return null;
}

/** Test only. */
export function resetLimits(): void {
  visits.clear();
  day = '';
  today = 0;
  running = 0;
}

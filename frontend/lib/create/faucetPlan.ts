// The faucet's rules (checkpoint 22c), apart from the server so the tests can run them: what to send an address,
// and how often. lib/create/faucet.ts reads the address and sends.

import type { Address } from 'viem';

export const HBAR_GIFT = 5n * 10n ** 18n; // in weibar, as Hedera's JSON-RPC takes HBAR values
export const USDC_GIFT = 1_000_000n;
/** An address with at least this much needs no HBAR from us. */
export const HBAR_ENOUGH = 3n * 10n ** 8n; // tinybar (3 HBAR), as the mirror node reports it
export const PER_VISITOR_PER_DAY = 2;
export const PER_DAY = 10;

export type Holder = { exists: boolean; tinybar: bigint; usdcLinked: boolean; usdc: bigint };

export type Plan = { hbar: boolean; usdc: boolean; needsLink: boolean };

/** What to send: only what's missing, each at most once per address. */
export function planGift(h: Holder, given: { hbar: boolean; usdc: boolean }): Plan {
  const hbar = !given.hbar && h.tinybar < HBAR_ENOUGH;
  const wantsUsdc = !given.usdc && h.usdc < USDC_GIFT;
  return { hbar, usdc: wantsUsdc && h.usdcLinked, needsLink: wantsUsdc && !h.usdcLinked };
}

const givenTo = new Map<string, { hbar: boolean; usdc: boolean }>();
const visitors = new Map<string, { day: string; addresses: Set<string> }>();
let day = '';
let today = 0;

/** Why this visitor can't be given anything for `address` now, or null. Counts a new address against the limits. */
export function admit(visitor: string, address: Address, now = Date.now()): string | null {
  const d = new Date(now).toISOString().slice(0, 10);
  if (d !== day) {
    day = d;
    today = 0;
  }
  const key = address.toLowerCase();
  if (givenTo.has(key)) return null; // the second half of a gift already counted
  const v = visitors.get(visitor);
  const mine = v && v.day === d ? v.addresses : new Set<string>();
  if (mine.size >= PER_VISITOR_PER_DAY) return `The faucet has funded ${PER_VISITOR_PER_DAY} addresses for you today. Come back tomorrow.`;
  if (today >= PER_DAY) return `The faucet has funded ${PER_DAY} addresses today, its daily limit. Come back tomorrow.`;
  mine.add(key);
  visitors.set(visitor, { day: d, addresses: mine });
  today++;
  givenTo.set(key, { hbar: false, usdc: false });
  return null;
}

export const given = (address: Address) => givenTo.get(address.toLowerCase()) ?? { hbar: false, usdc: false };
export const record = (address: Address, what: 'hbar' | 'usdc') => {
  const g = given(address);
  givenTo.set(address.toLowerCase(), { ...g, [what]: true });
};

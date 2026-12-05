// A swarm re-prices itself with demand. The price lives in ENS (`queue.price` on research.bob.queue.eth), the one
// place buyers read it from, and bob's agent may write it with its own record key (QueueRegistrar grants that key
// `queue.price`, nothing that moves money). So a new price is public before the server charges it.
//
// The rule, checked after every sale and every few minutes:
//   - up one step   when buyers queue (2+ waiting), sales are brisk (10+ in the last hour), or the work got
//                   expensive (recent sales cost more than 40% of the price): busy or thin margins cost more
//   - down one step when nobody is waiting, the last hour had at most 2 sales, and the price hasn't moved for an hour
//   - at most one change per 10 minutes, between 0.01 and 0.03 USDC
// The floor is several times what a question costs bob (~0.002), so a change never sells at a loss.

import { parsePrice, type Price } from '../provider/price.ts';

/** USDC units per call, lowest first. */
export const LADDER = [10_000n, 15_000n, 20_000n, 30_000n] as const;

export const MIN_GAP_MS = 10 * 60_000;
export const QUIET_MS = 60 * 60_000;
const HOUR = 60 * 60_000;

export type Demand = {
  /** Jobs waiting behind the one running. */
  waiting: number;
  /** When each recent sale happened (ms), and what its work cost bob. */
  sales: { at: number; cost: bigint }[];
};

export type Decision = { to: bigint; reason: string } | null;

/** "0.015 USDC / call" from 15000n. */
export function priceText(units: bigint): string {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${whole}${frac ? `.${frac}` : ''} USDC / call`;
}

/** The ladder step at or just below a price (a price set by hand may sit between steps). */
export function stepOf(units: bigint): number {
  let i = 0;
  while (i + 1 < LADDER.length && LADDER[i + 1] <= units) i++;
  return i;
}

/** What the price should become, if anything. `changedAt` is when it last changed (ms). */
export function decide(price: Price, d: Demand, now: number, changedAt: number): Decision {
  if (price.per !== 'call') throw new Error('a swarm is priced per call');
  if (now - changedAt < MIN_GAP_MS) return null;
  const step = stepOf(price.units);
  const lastHour = d.sales.filter((s) => now - s.at < HOUR);
  const recent = d.sales.slice(-5);
  const avgCost = recent.length ? recent.reduce((n, s) => n + s.cost, 0n) / BigInt(recent.length) : 0n;

  const up =
    d.waiting >= 2 ? `${d.waiting} buyers waiting`
    : lastHour.length >= 10 ? `${lastHour.length} sales in the last hour`
    : avgCost * 10n > price.units * 4n ? `work costs ${avgCost} a question, over 40% of the price`
    : null;
  if (up) return step + 1 < LADDER.length ? { to: LADDER[step + 1], reason: up } : null;

  const quiet = d.waiting === 0 && lastHour.length <= 2 && now - changedAt >= QUIET_MS;
  if (quiet && step > 0) {
    const to = LADDER[step - 1];
    // Never step down into thin margins.
    if (avgCost * 10n > to * 4n) return null;
    return { to, reason: `quiet: ${lastHour.length} sales in the last hour, nobody waiting` };
  }
  return null;
}

export const asPrice = (units: bigint): Price => parsePrice(priceText(units));

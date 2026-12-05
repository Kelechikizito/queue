// The swarm's re-pricing rule, and the repricer that writes ENS before it charges.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Hex } from 'viem';

import { parsePrice } from '../provider/price.ts';
import { decide, LADDER, MIN_GAP_MS, priceText, QUIET_MS, stepOf, type Demand } from './pricing.ts';
import { Repricer } from './reprice.ts';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const p = (units: bigint) => parsePrice(priceText(units));
const sales = (n: number, cost = 2_000n, ago = 60_000): Demand['sales'] => Array.from({ length: n }, (_, i) => ({ at: NOW - ago - i, cost }));

test('prices print as the ENS text and parse back; the ladder runs 0.01 to 0.03', () => {
  assert.deepEqual(LADDER.map(priceText), ['0.01 USDC / call', '0.015 USDC / call', '0.02 USDC / call', '0.03 USDC / call']);
  for (const u of LADDER) assert.equal(parsePrice(priceText(u)).units, u);
  assert.equal(priceText(1_000_000n), '1 USDC / call');
  assert.equal(stepOf(10_000n), 0);
  assert.equal(stepOf(17_000n), 1); // between steps: the one below
  assert.equal(stepOf(99_000n), 3);
});

test('busy: two waiting, or ten sales in an hour, raises one step', () => {
  const old = NOW - HOUR;
  assert.deepEqual(decide(p(10_000n), { waiting: 2, sales: [] }, NOW, old), { to: 15_000n, reason: '2 buyers waiting' });
  assert.deepEqual(decide(p(15_000n), { waiting: 0, sales: sales(10) }, NOW, old), { to: 20_000n, reason: '10 sales in the last hour' });
  assert.equal(decide(p(10_000n), { waiting: 1, sales: sales(9) }, NOW, old), null);
});

test('expensive work raises the price: recent sales costing over 40% of it', () => {
  const d = decide(p(10_000n), { waiting: 0, sales: sales(5, 4_500n) }, NOW, NOW - HOUR);
  assert.equal(d?.to, 15_000n);
  assert.match(d!.reason, /costs 4500/);
});

test('quiet for an hour lowers one step, but never into thin margins or below the floor', () => {
  const quiet: Demand = { waiting: 0, sales: sales(1, 2_000n, 30 * 60_000) };
  assert.equal(decide(p(20_000n), quiet, NOW, NOW - QUIET_MS)?.to, 15_000n);
  assert.equal(decide(p(20_000n), quiet, NOW, NOW - QUIET_MS + 1), null); // not quiet long enough
  assert.equal(decide(p(10_000n), quiet, NOW, NOW - 2 * QUIET_MS), null); // the floor
  const pricey: Demand = { waiting: 0, sales: [{ at: NOW - 2 * HOUR, cost: 7_000n }] };
  assert.equal(decide(p(20_000n), pricey, NOW, NOW - 2 * QUIET_MS), null); // 0.015 would leave under 60%
});

test('at most one change per 10 minutes, and nothing above the top step', () => {
  const busy: Demand = { waiting: 5, sales: sales(20) };
  assert.equal(decide(p(10_000n), busy, NOW, NOW - MIN_GAP_MS + 1), null);
  assert.equal(decide(p(10_000n), busy, NOW, NOW - MIN_GAP_MS)?.to, 15_000n);
  assert.equal(decide(p(30_000n), busy, NOW, 0), null);
});

test('a per-token price is not a swarm price', () => {
  assert.throws(() => decide(parsePrice('0.002 USDC / 1k tokens'), { waiting: 9, sales: [] }, NOW, 0), /per call/);
});

test('the repricer writes ENS first, then charges the new price, and logs it on HCS', async () => {
  const service = { name: 'research.bob.queue.eth', price: p(10_000n), priceText: '0.01 USDC / call' };
  const demand = { waiting: 3, sales: [] as Demand['sales'] };
  const order: string[] = [];
  const lines: string[] = [];
  const write = async (text: string): Promise<Hex> => {
    order.push(`ens ${text} while charging ${service.priceText}`);
    return '0xabc';
  };
  const r = new Repricer(service, () => demand, write, (l) => lines.push(l), { changedAt: 0, log: () => {} });

  assert.equal(await r.check(NOW), 15_000n);
  assert.deepEqual(order, ['ens 0.015 USDC / call while charging 0.01 USDC / call']);
  assert.equal(service.priceText, '0.015 USDC / call');
  assert.equal(service.price.units, 15_000n);
  assert.deepEqual(JSON.parse(lines[0]), { v: 1, service: 'research.bob.queue.eth', reprice: { from: '0.01 USDC / call', to: '0.015 USDC / call', reason: '3 buyers waiting', ens: '0xabc' } });

  // The gap holds it still, even though buyers still wait.
  assert.equal(await r.check(NOW + 60_000), null);
  assert.equal(await r.check(NOW + MIN_GAP_MS), 20_000n);
});

test('a failed ENS write leaves the price as it was, and nothing is logged', async () => {
  const service = { name: 'research.bob.queue.eth', price: p(10_000n), priceText: '0.01 USDC / call' };
  const lines: string[] = [];
  const r = new Repricer(service, () => ({ waiting: 4, sales: [] }), async () => { throw new Error('out of gas'); }, (l) => lines.push(l), { log: () => {} });
  assert.equal(await r.check(NOW), null);
  assert.equal(service.priceText, '0.01 USDC / call');
  assert.equal(lines.length, 0);
});

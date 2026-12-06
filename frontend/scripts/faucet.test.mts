// The /create faucet's rules (checkpoint 22c): only what an address is missing, each thing once, and a few
// addresses a day per visitor and in total.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { admit, given, HBAR_ENOUGH, PER_DAY, PER_VISITOR_PER_DAY, planGift, record, USDC_GIFT } from '../lib/create/faucetPlan.ts';

const fresh = { exists: false, tinybar: 0n, usdcLinked: false, usdc: 0n };
const none = { hbar: false, usdc: false };

test('a fresh address gets HBAR first, and must link USDC before it gets any', () => {
  assert.deepEqual(planGift(fresh, none), { hbar: true, usdc: false, needsLink: true });
  const linked = { exists: true, tinybar: 5n * 10n ** 8n, usdcLinked: true, usdc: 0n };
  assert.deepEqual(planGift(linked, { hbar: true, usdc: false }), { hbar: false, usdc: true, needsLink: false });
});

test('only what is missing, and never twice', () => {
  const rich = { exists: true, tinybar: HBAR_ENOUGH, usdcLinked: true, usdc: USDC_GIFT };
  assert.deepEqual(planGift(rich, none), { hbar: false, usdc: false, needsLink: false });
  assert.deepEqual(planGift(fresh, { hbar: true, usdc: true }), { hbar: false, usdc: false, needsLink: false });
});

test('two addresses per visitor a day; the second half of a gift is not counted again', () => {
  const t = Date.parse('2026-12-06T12:00:00Z');
  const a = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as `0x${string}`;
  assert.equal(admit('v1', a(1), t), null);
  assert.equal(admit('v1', a(1), t), null, 'same address again: already counted');
  assert.equal(admit('v1', a(2), t), null);
  assert.match(admit('v1', a(3), t) ?? '', new RegExp(`${PER_VISITOR_PER_DAY} addresses for you today`));
  assert.equal(admit('v1', a(3), t + 86_400_000), null, 'a new day');
  record(a(1), 'hbar');
  assert.deepEqual(given(a(1)), { hbar: true, usdc: false });
  assert.deepEqual(given(a(1).toUpperCase().replace('0X', '0x') as `0x${string}`), { hbar: true, usdc: false }, 'any case');
});

test('at most PER_DAY addresses a day in total', () => {
  const t = Date.parse('2026-12-09T12:00:00Z');
  for (let i = 0; i < PER_DAY; i++) assert.equal(admit(`w${i}`, `0x${(1000 + i).toString(16).padStart(40, '0')}`, t), null);
  assert.match(admit('w-last', `0x${'f'.repeat(40)}`, t) ?? '', /daily limit/);
});

// What counts as an agent's earnings, on mirror-node-shaped transactions.   cd frontend && pnpm test

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { earnedFrom, type MirrorTransaction } from '../lib/earnings.ts';

const ME = '0.0.500';
const opts = { token: '0.0.429274', facilitator: '0.0.11744388', escrow: '0.0.11754245' };
const tx = (id: string, ts: string, transfers: [string, number][], result = 'SUCCESS', token = opts.token): MirrorTransaction => ({
  transaction_id: id,
  consensus_timestamp: ts,
  result,
  token_transfers: transfers.map(([account, amount]) => ({ token_id: token, account, amount })),
});

test('an x402 sale (the facilitator pays the fee) counts', () => {
  const e = earnedFrom([tx('0.0.11744388-1796563032-912989893', '1796563035.1', [['0.0.900', -5000], [ME, 5000]])], ME, opts);
  assert.deepEqual(e, { units: 5000, sales: 1, lastTx: '0.0.11744388-1796563032-912989893' });
});

test('a payment channel paying out (from the escrow) counts', () => {
  const e = earnedFrom([tx('0.0.777-1-2', '10.0', [[opts.escrow, -1200], [ME, 1200]])], ME, opts);
  assert.equal(e.units, 1200);
  assert.equal(e.sales, 1);
});

test('a top-up from the owner, a payment out, a failed transaction and another token do not count', () => {
  const e = earnedFrom(
    [
      tx('0.0.7314364-1796520500-1', '1.0', [['0.0.7314364', -3_000_000], [ME, 3_000_000]]),
      tx('0.0.11744388-2-0', '2.0', [[ME, -10_000], ['0.0.901', 10_000]]),
      tx('0.0.11744388-3-0', '3.0', [['0.0.900', -5000], [ME, 5000]], 'INSUFFICIENT_TOKEN_BALANCE'),
      tx('0.0.11744388-4-0', '4.0', [['0.0.900', -5000], [ME, 5000]], 'SUCCESS', '0.0.999'),
    ],
    ME,
    opts,
  );
  assert.deepEqual(e, { units: 0, sales: 0, lastTx: null });
});

test('sales add up, a repeated page entry counts once, and the latest is the newest by time', () => {
  const a = tx('0.0.11744388-5-0', '5.0', [['0.0.900', -10_000], [ME, 10_000]]);
  const b = tx('0.0.11744388-9-0', '9.0', [['0.0.900', -5000], [ME, 5000]]);
  const e = earnedFrom([a, b, a], ME, opts);
  assert.deepEqual(e, { units: 15_000, sales: 2, lastTx: '0.0.11744388-9-0' });
});

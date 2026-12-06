import assert from 'node:assert/strict';
import { test } from 'node:test';

import { due, keyOf, parseFailed, recordFailure, RETRY_DELAYS_MS, succeeded, type Failed } from './retry.ts';

const ev = { tx: '0xAAA', block: 100n, logIndex: 2 };

test('a first failure is queued for the next poll', () => {
  const r = recordFailure([], ev, 'timeout', 1_000);
  assert.equal(r.gaveUp, false);
  assert.deepEqual(r.queue, [{ tx: '0xAAA', block: '100', logIndex: 2, attempts: 1, nextAt: 1_000 + RETRY_DELAYS_MS[0], error: 'timeout' }]);
});

test('each failure of the same event waits longer, in one entry', () => {
  let q: Failed[] = [];
  for (let i = 0; i < 3; i++) q = recordFailure(q, ev, 'nonce too low', 0).queue;
  assert.equal(q.length, 1);
  assert.equal(q[0].attempts, 3);
  assert.equal(q[0].nextAt, RETRY_DELAYS_MS[2]);
});

test('the event is dropped after the last retry', () => {
  let q: Failed[] = [];
  let gaveUp = false;
  for (let i = 0; i <= RETRY_DELAYS_MS.length; i++) ({ queue: q, gaveUp } = recordFailure(q, ev, 'reverted', 0));
  assert.equal(gaveUp, true);
  assert.deepEqual(q, []);
});

test('only due events come back, oldest block first', () => {
  let q = recordFailure([], { tx: '0xB', block: 200n, logIndex: 0 }, 'x', 0).queue;
  q = recordFailure(q, { tx: '0xA', block: 100n, logIndex: 5 }, 'x', 0).queue;
  q = recordFailure(q, { tx: '0xC', block: 50n, logIndex: 0 }, 'x', 1_000_000).queue;
  assert.deepEqual(due(q, RETRY_DELAYS_MS[0]).map((f) => f.tx), ['0xA', '0xB']);
});

test('success removes the event, whatever the case of its hash', () => {
  const q = recordFailure([], ev, 'x', 0).queue;
  assert.deepEqual(succeeded(q, { tx: '0xaaa', logIndex: 2 }), []);
  assert.equal(succeeded(q, { tx: '0xaaa', logIndex: 3 }).length, 1);
  assert.equal(keyOf({ tx: '0xAbC', logIndex: 1 }), '0xabc#1');
});

test('long errors are cut, and malformed state entries are ignored', () => {
  assert.equal(recordFailure([], ev, 'e'.repeat(1_000), 0).entry.error.length, 300);
  const good = recordFailure([], ev, 'x', 0).queue[0];
  assert.deepEqual(parseFailed([good, { tx: 1 }, { ...good, block: 'abc' }, null]), [good]);
  assert.deepEqual(parseFailed(undefined), []);
});

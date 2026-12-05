// bob pays his own gas: the meter's fee math, the HBAR → USDC conversion, and what's owed after collections.

import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import type { Address } from 'viem';

import { owed, usdcFor, type Collection } from './gas.ts';
import { chargedTinybar, meter, readMeter, type GasLine } from './meter.ts';

const BOB: Address = '0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7';
const ALICE: Address = '0x02B6cC30dF2e3d1F3A64f5C220e958542706069E';
const GWEI = 1_000_000_000n;

test('a transaction costs its gas used, but never less than 80% of its limit, at the effective price', () => {
  // 178,054 used of 293,074 (the relayer's last execute): Hedera bills 80% of the limit, 234,460 gas.
  assert.equal(chargedTinybar(178_054n, 293_074n, 2_100n * GWEI), (234_460n * 2_100n * GWEI) / 10_000_000_000n);
  // used above the floor: billed what was used
  assert.equal(chargedTinybar(100n, 100n, 10_000_000_000n), 100n);
  // a padding of 1.25x makes the floor exactly what was used
  const used = 1_000_000n;
  assert.equal(chargedTinybar(used, (used * 5n) / 4n, 10_000_000_000n), used);
  // rounds up to a whole tinybar
  assert.equal(chargedTinybar(1n, 1n, 1n), 1n);
});

test('HBAR becomes USDC at the network rate, rounded up', () => {
  const rate = { cents: 446, hbars: 100 }; // 1 HBAR = $0.0446
  assert.equal(usdcFor(100_000_000n, rate), 44_600n); // 1 HBAR = 0.0446 USDC
  assert.equal(usdcFor(300_000_000n, rate), 133_800n); // a PQ-signed call, ~3 HBAR = ~0.13 USDC
  assert.equal(usdcFor(2_465_445n, rate), 1_100n); // one exact settlement's fee: ~0.0011 USDC
  assert.equal(usdcFor(1n, rate), 1n); // never rounds a debt down to nothing
  assert.equal(usdcFor(0n, rate), 0n);
});

test('what an account owes: its unpaid lines, per payer; collected lines and other accounts are not counted', () => {
  const line = (account: Address, payer: GasLine['payer'], tx: string, tinybar: number): GasLine =>
    ({ at: '', account: account.toLowerCase() as Address, payer, what: '', tx, tinybar: String(tinybar) });
  const lines = [
    line(BOB, 'relayer', '0xa', 100), line(BOB, 'relayer', '0xb', 200), line(BOB, 'facilitator', '0.0.5@1.2', 7),
    line(ALICE, 'relayer', '0xc', 1_000),
  ];
  const before = owed(BOB, lines, []);
  assert.deepEqual(before.relayer, { tinybar: 300n, txs: ['0xa', '0xb'] });
  assert.deepEqual(before.facilitator, { tinybar: 7n, txs: ['0.0.5@1.2'] });

  const paid: Collection = { at: '', account: BOB.toLowerCase() as Address, payer: 'relayer', txs: ['0xa'], tinybar: '100', usdc: '1', rate: { cents: 1, hbars: 1 }, tx: '0x01' };
  assert.deepEqual(owed(BOB, lines, [paid]).relayer, { tinybar: 200n, txs: ['0xb'] });
  // alice's collection doesn't pay bob's debt, even for the same tx id
  assert.deepEqual(owed(BOB, lines, [{ ...paid, account: ALICE.toLowerCase() as Address, txs: ['0xb'] }]).relayer.tinybar, 300n);
  assert.equal(owed(ALICE, lines, [paid]).relayer.tinybar, 1_000n);
});

test('the meter appends lines any process can read back, by lowercase account; a torn last line is skipped', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'meter-')), 'gas-meter.jsonl');
  meter({ account: BOB, payer: 'relayer', what: 'execute', tx: '0xabc', tinybar: '42' }, file);
  meter({ account: BOB, payer: 'facilitator', what: 'exact settlement', tx: '0.0.1@2.3', tinybar: '7' }, file);
  const { appendFileSync } = await import('node:fs');
  appendFileSync(file, '{"at":"torn');
  const lines = readMeter(file);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].account, BOB.toLowerCase());
  assert.deepEqual(owed(BOB, lines, []).relayer.tinybar, 42n);
});

test('a call the account policy held is reported as held, with its reason; other logs are ignored', async () => {
  const { encodeAbiParameters, encodeEventTopics, parseAbiItem, pad } = await import('viem');
  const { heldIn } = await import('./relay.ts');
  const event = parseAbiItem('event ActionHeld(uint256 indexed id, address indexed target, uint256 value, bytes data, uint8 reason, uint256 expiresAt)');
  const topics = encodeEventTopics({ abi: [event], eventName: 'ActionHeld', args: { id: 7n, target: ALICE } });
  const data = encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }, { type: 'uint8' }, { type: 'uint256' }], [0n, '0x', 4, 1n]);
  const log = { address: BOB, topics, data } as never;
  assert.deepEqual(heldIn([log], BOB), { id: 7n, reason: 'over the daily limit' });
  assert.equal(heldIn([log], ALICE), undefined); // only the account's own event counts
  assert.equal(heldIn([{ address: BOB, topics: [pad('0x01')], data: '0x' } as never], BOB), undefined);
});

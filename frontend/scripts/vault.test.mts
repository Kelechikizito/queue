// The key vault without a browser or a passkey: random bytes stand in for the passkey's PRF secret.
//   cd frontend && pnpm test

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { decodeLocked, encodeLocked, lockKit, MAX_RECORD_BYTES, toBase64, unlockKit } from '../lib/vault/format.ts';
import { recordsFromMessages, type MirrorMessage } from '../lib/vault/mirror.ts';

const kit = {
  kind: 'queue-agent-kit/v1',
  label: 'carol',
  agent: { publicKey: `0x${'ab'.repeat(32)}`, secretKey: `0x${'cd'.repeat(64)}` },
  record: { privateKey: `0x${'ef'.repeat(32)}`, address: `0x${'12'.repeat(20)}` },
  registration: { name: 'carol', description: 'Summaries', queue: { label: 'carol', services: [{ label: 'summarize', context: 'x'.repeat(200) }] } },
};
const credentialId = new Uint8Array(randomBytes(32));
const prf = new Uint8Array(randomBytes(32));

test('a locked kit opens with the same passkey secret, and only with it', async () => {
  const locked = await lockKit(kit, 'carol', credentialId, prf);
  assert.deepEqual(await unlockKit(locked, prf), kit);
  await assert.rejects(unlockKit(locked, new Uint8Array(randomBytes(32))), /can't unlock/);
});

test('the secret keys are not in the locked bytes', async () => {
  const bytes = encodeLocked(await lockKit(kit, 'carol', credentialId, prf));
  const text = Buffer.from(bytes).toString('latin1') + Buffer.from(bytes).toString('hex');
  assert.ok(!text.includes('cdcdcdcd') && !text.includes('efefefef'));
});

test('encode then decode gives the same record', async () => {
  const locked = await lockKit(kit, 'carol', credentialId, prf);
  const back = decodeLocked(encodeLocked(locked))!;
  assert.equal(back.label, 'carol');
  assert.deepEqual(back.credentialId, credentialId);
  assert.deepEqual(await unlockKit(back, prf), kit);
});

test('a record moved to another name or passkey id fails to open', async () => {
  const locked = await lockKit(kit, 'carol', credentialId, prf);
  await assert.rejects(unlockKit({ ...locked, label: 'mallory' }, prf), /can't unlock/);
  await assert.rejects(unlockKit({ ...locked, credentialId: new Uint8Array(randomBytes(32)) }, prf), /can't unlock/);
});

test('flipped ciphertext bits fail to open', async () => {
  const locked = await lockKit(kit, 'carol', credentialId, prf);
  const ciphertext = locked.ciphertext.slice();
  ciphertext[5] ^= 1;
  await assert.rejects(unlockKit({ ...locked, ciphertext }, prf), /can't unlock/);
});

test('decode refuses what is not a vault record', () => {
  assert.equal(decodeLocked(new TextEncoder().encode('{"v":1,"service":"receipt"}')), null);
  assert.equal(decodeLocked(new Uint8Array(MAX_RECORD_BYTES + 1)), null);
  const bad = new Uint8Array([...new TextEncoder().encode('QKV1'), 3, ...new TextEncoder().encode('A_B'), 16, ...new Uint8Array(16), ...new Uint8Array(60)]);
  assert.equal(decodeLocked(bad), null);
});

test('a bad name is refused when locking', async () => {
  await assert.rejects(lockKit(kit, 'Not A Name', credentialId, prf), /bad name/);
});

const msg = (seq: number, bytes: Uint8Array, chunk?: { n: number; total: number; start: string }): MirrorMessage => ({
  consensus_timestamp: `17000000${seq}.000000000`,
  sequence_number: seq,
  message: toBase64(bytes),
  chunk_info: chunk ? { initial_transaction_id: { account_id: '0.0.1', transaction_valid_start: chunk.start, nonce: 0 }, number: chunk.n, total: chunk.total } : null,
});

test('the mirror read joins chunks, skips other messages and incomplete groups, and keeps order', async () => {
  const a = encodeLocked(await lockKit(kit, 'carol', credentialId, prf));
  const b = encodeLocked(await lockKit({ ...kit, label: 'dave' }, 'dave', credentialId, prf));
  const half = Math.ceil(b.length / 2);
  const records = recordsFromMessages([
    msg(1, a),
    msg(2, new TextEncoder().encode('hello')),
    msg(4, b.slice(half), { n: 2, total: 2, start: '1.2' }), // out of order on purpose
    msg(3, b.slice(0, half), { n: 1, total: 2, start: '1.2' }),
    msg(5, a.slice(0, 40), { n: 1, total: 2, start: '9.9' }), // its second chunk never arrived
  ]);
  assert.deepEqual(records.map((r) => [r.label, r.sequence]), [['carol', 1], ['dave', 3]]);
  assert.deepEqual(await unlockKit(records[1], prf), { ...kit, label: 'dave' });
});

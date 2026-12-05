import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { concat, encodeAbiParameters, keccak256, namehash, toHex } from 'viem';

import { keygen } from '../pq/slhDsa.ts';
import { creditOf, Ledger, type Entry } from './channels.ts';
import { receiptMessage } from './hcs.ts';
import { buildRequest, DEFAULT_MAX_TOKENS, SEED } from './ollama.ts';
import { chargeFor, costOf, holdFor, parsePrice, TEMPLATE_TOKENS } from './price.ts';
import { receiptDigest, signReceipt, textHash, verifyReceipt, type Receipt } from './receipt.ts';
import { decodePayment, encodeHeader, SCHEME, X402_VERSION } from './x402.ts';

const escrow = '0x4c109B711E59fa9ca08591873AC1469B0329DAd9';
const receipt: Receipt = {
  channelId: 7n,
  serviceNode: namehash('llama-3b.alice.queue.eth'),
  requestHash: textHash('{"model":"llama3.2:3b"}'),
  outputHash: textHash('hello'),
  modelHash: `0x${'ab'.repeat(32)}`,
  cumulativeAmount: 1_234n,
};

test('prices: the registration text becomes USDC units, per 1k tokens or per call', () => {
  assert.equal(parsePrice('0.002 USDC / 1k tokens').units, 2_000n);
  assert.equal(parsePrice('1 USDC / 1k tokens').units, 1_000_000n);
  assert.equal(parsePrice('0.000001 USDC / 1k tokens').units, 1n);
  assert.equal(parsePrice('0.000001 USDC / 1k tokens').per, '1k tokens');
  for (const bad of ['0 USDC / 1k tokens', '0.0000001 USDC / 1k tokens', '0.002 USDC', '-1 USDC / 1k tokens', '0.002 HBAR / 1k tokens', '0 USDC / call', '1 USDC / calls']) {
    assert.throws(() => parsePrice(bad), Error, bad);
  }
});

test('costs round up to a whole unit; the hold covers prompt bytes, the template and max_tokens', () => {
  assert.equal(costOf(0, 2_000n), 0n);
  assert.equal(costOf(1, 2_000n), 2n);
  assert.equal(costOf(1, 1n), 1n); // a thousandth of a unit still costs one unit
  assert.equal(costOf(1_000, 1n), 1n);
  assert.equal(costOf(1_001, 1n), 2n);
  assert.equal(holdFor(100, 256, { per: '1k tokens', units: 2_000n }), costOf(100 + TEMPLATE_TOKENS + 256, 2_000n));
  // Per call: the hold and the charge are the price, whatever the tokens.
  const flat = parsePrice('0.01 USDC / call');
  assert.deepEqual(flat, { per: 'call', units: 10_000n });
  assert.equal(holdFor(100, 256, flat), 10_000n);
  assert.equal(chargeFor(5, 10_000n, flat), 10_000n);
  assert.equal(chargeFor(50, 1_000n, { per: '1k tokens', units: 2_000n }), 100n);
  assert.equal(chargeFor(5_000, 1_000n, { per: '1k tokens', units: 2_000n }), 1_000n);
});

test('credit is the newest voucher, capped at the deposit, minus what was spent', () => {
  const e: Entry = { buyer: '0x0000000000000000000000000000000000000b0b', deposit: '1000', expiresAt: 0, spent: '300' };
  assert.equal(creditOf(e), -300n); // no voucher yet
  assert.equal(creditOf({ ...e, voucher: { amount: '800', signature: '' } }), 500n);
  assert.equal(creditOf({ ...e, voucher: { amount: '5000', signature: '' } }), 700n);
});

test('the receipt digest is EIP-712 over the "Queue Receipt" domain, worked out by hand', () => {
  const domain = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }],
      [
        keccak256(toHex('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)')),
        keccak256(toHex('Queue Receipt')),
        keccak256(toHex('1')),
        296n,
        escrow,
      ],
    ),
  );
  const struct = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }],
      [
        keccak256(toHex('Receipt(uint256 channelId,bytes32 serviceNode,bytes32 requestHash,bytes32 outputHash,bytes32 modelHash,uint256 cumulativeAmount)')),
        receipt.channelId,
        receipt.serviceNode,
        receipt.requestHash,
        receipt.outputHash,
        receipt.modelHash,
        receipt.cumulativeAmount,
      ],
    ),
  );
  assert.equal(receiptDigest(296n, escrow, receipt), keccak256(concat(['0x1901', domain, struct])));
});

test('a signed receipt verifies with the operator key only, and only for that receipt', () => {
  const alice = keygen(new Uint8Array(48).fill(1));
  const bob = keygen(new Uint8Array(48).fill(2));
  const digest = receiptDigest(296n, escrow, receipt);
  const sig = signReceipt(digest, alice.secretKey);
  assert.equal(verifyReceipt(digest, sig, alice.publicKey), true);
  assert.equal(verifyReceipt(digest, sig, bob.publicKey), false);
  assert.equal(verifyReceipt(receiptDigest(296n, escrow, { ...receipt, cumulativeAmount: 1n }), sig, alice.publicKey), false);
});

test('the HCS message fits in one HCS message (1,024 bytes) and names the receipt', () => {
  const digest = receiptDigest(296n, escrow, receipt);
  const m = receiptMessage('llama-3b.alice.queue.eth', receipt, digest);
  assert.ok(Buffer.byteLength(m) < 1024, `${Buffer.byteLength(m)} bytes`);
  assert.equal(JSON.parse(m).receipt, digest);
});

test('payment headers: a good one decodes; anything else is refused with a reason', () => {
  const good = { x402Version: X402_VERSION, accepted: { scheme: SCHEME }, payload: { channelId: '3', cumulativeAmount: '500', signature: Buffer.from([1, 2]).toString('base64') } };
  assert.deepEqual(decodePayment(encodeHeader(good)), { channelId: 3n, cumulativeAmount: 500n, signature: Buffer.from([1, 2]) });
  assert.throws(() => decodePayment('not base64 json!'), /base64 JSON/);
  assert.throws(() => decodePayment(encodeHeader({ ...good, x402Version: 1 })), /x402Version/);
  assert.throws(() => decodePayment(encodeHeader({ ...good, accepted: { scheme: 'exact' } })), /scheme/);
  assert.throws(() => decodePayment(encodeHeader({ ...good, payload: { ...good.payload, cumulativeAmount: '-1' } })), /whole numbers/);
  assert.throws(() => decodePayment(encodeHeader({ ...good, payload: { ...good.payload, channelId: '1e3' } })), /whole numbers/);
});

test('requests: one fixed shape for Ollama, deterministic settings, bad bodies refused', () => {
  const { request, promptBytes } = buildRequest('llama3.2:3b', { messages: [{ role: 'user', content: 'héllo' }], extra: 'ignored' });
  assert.deepEqual(request, {
    model: 'llama3.2:3b',
    messages: [{ role: 'user', content: 'héllo' }],
    stream: false,
    options: { temperature: 0, seed: SEED, num_ctx: 4096, num_predict: DEFAULT_MAX_TOKENS },
  });
  assert.equal(promptBytes, 6 + 4); // UTF-8 bytes of the content and the role
  for (const bad of [
    {},
    { messages: [] },
    { messages: [{ role: 'tool', content: 'x' }] },
    { messages: [{ role: 'user', content: 1 }] },
    { messages: [{ role: 'user', content: 'x' }], max_tokens: 0 },
    { messages: [{ role: 'user', content: 'x' }], max_tokens: 1025 },
    { messages: [{ role: 'user', content: 'x' }], max_tokens: 2.5 },
    { messages: [{ role: 'user', content: 'x'.repeat(16_384) }] },
  ]) {
    assert.throws(() => buildRequest('m', bad), Error, JSON.stringify(bad).slice(0, 60));
  }
});

test('the ledger survives a restart', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'queue-ledger-')), 'provider.json');
  const a = new Ledger(file);
  a.channels['1'] = { buyer: '0x0000000000000000000000000000000000000b0b', deposit: '10', expiresAt: 5, spent: '2', voucher: { amount: '4', signature: 'AQI=' } };
  a.save();
  assert.deepEqual(new Ledger(file).channels, a.channels);
});

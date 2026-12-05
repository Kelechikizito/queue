// The whole provider in-process: a fake chain and a fake model, real SLH-DSA vouchers and receipts.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import { hexToBytes, namehash, recoverAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { CTX_ERC1271 } from '../account/message.ts';
import { voucherDigest, voucherTypes, escrowDomain } from '../channel/voucher.ts';
import { keygen, sign } from '../pq/slhDsa.ts';
import { Channels, CLOSE_MARGIN_SECONDS, Ledger, OPEN, type ChannelInfo, type Escrow } from './channels.ts';
import type { Answer, OllamaRequest } from './ollama.ts';
import { costOf, holdFor } from './price.ts';
import { receiptDigest, textHash, verifyReceipt, type Receipt } from './receipt.ts';
import { createProvider } from './server.ts';
import { decodeHeader, encodeHeader, SCHEME, X402_VERSION, type PaymentRequired, type Requirements, type VoucherResponse } from './x402.ts';

const ESCROW: Address = '0x4c109B711E59fa9ca08591873AC1469B0329DAd9';
const USDC: Address = '0x0000000000000000000000000000000000068cDa';
const ALICE_ACCOUNT: Address = '0x02B6cC30dF2e3d1F3A64f5C220e958542706069E';
const BOB_ACCOUNT: Address = '0x0000000000000000000000000000000000000B0b';
const NODE = namehash('llama-3b.alice.queue.eth');
const PRICE = { per: '1k tokens', units: 2_000n } as const; // 0.002 USDC / 1k tokens
const PER_1K = PRICE.units;
const NOW = 1_800_000_000;

const alice = keygen(new Uint8Array(48).fill(1));
const bob = keygen(new Uint8Array(48).fill(2));
const carol = privateKeyToAccount('0x59c6995e998f97a0a0c2c7f0f1e4f0c8a4e5c7b1f4b3a2d1c0b9a8f7e6d5c4b3'); // a plain wallet

/** Channels on the fake escrow. 1: bob (PQ). 2: carol (ECDSA). 3: another service. 4: someone else paid. 5: closed. 6: expiring. */
const chain: Record<string, ChannelInfo> = {
  '1': { buyer: BOB_ACCOUNT, expiresAt: NOW + 86_400, status: OPEN, payee: ALICE_ACCOUNT, serviceNode: NODE, deposit: 1_000_000n },
  '2': { buyer: carol.address, expiresAt: NOW + 86_400, status: OPEN, payee: ALICE_ACCOUNT, serviceNode: NODE, deposit: 50_000n },
  '3': { buyer: BOB_ACCOUNT, expiresAt: NOW + 86_400, status: OPEN, payee: ALICE_ACCOUNT, serviceNode: namehash('other.alice.queue.eth'), deposit: 1n },
  '4': { buyer: BOB_ACCOUNT, expiresAt: NOW + 86_400, status: OPEN, payee: BOB_ACCOUNT, serviceNode: NODE, deposit: 1n },
  '5': { buyer: BOB_ACCOUNT, expiresAt: NOW + 86_400, status: 2, payee: ALICE_ACCOUNT, serviceNode: NODE, deposit: 1n },
  '6': { buyer: BOB_ACCOUNT, expiresAt: NOW + CLOSE_MARGIN_SECONDS - 1, status: OPEN, payee: ALICE_ACCOUNT, serviceNode: NODE, deposit: 1_000_000n },
};
const escrow: Escrow = {
  channelOf: async (id) => chain[id.toString()] ?? { buyer: '0x0000000000000000000000000000000000000000', expiresAt: 0, status: 0, payee: '0x0000000000000000000000000000000000000000', serviceNode: `0x${'00'.repeat(32)}`, deposit: 0n },
  pqKeyOf: async (buyer) => (buyer === BOB_ACCOUNT ? bob.publicKey : null),
  verifyWallet: async (buyer, digest, signature) => (await recoverAddress({ hash: digest, signature })) === buyer,
};

/** The fake model: 20 prompt tokens and 30 output tokens, unless told otherwise. */
let usage = { promptTokens: 20, outputTokens: 30 };
const infer = async (r: OllamaRequest): Promise<Answer> => ({ text: `echo: ${r.messages.at(-1)!.content}`, ...usage });

const published: { receipt: Receipt; digest: Hex }[] = [];
const channels = new Channels({ name: 'llama-3b.alice.queue.eth', node: NODE, payee: ALICE_ACCOUNT, escrow: ESCROW, chainId: 296n }, escrow, new Ledger(null), () => NOW);
const server = createProvider({
  service: {
    name: 'llama-3b.alice.queue.eth', node: NODE, payee: ALICE_ACCOUNT, escrow: ESCROW, chainId: 296n, usdc: USDC,
    price: PRICE, priceText: '0.002 USDC / 1k tokens', model: 'llama3.2:3b', modelHash: `0x${'cd'.repeat(32)}`, url: 'http://localhost:4021/x402',
  },
  channels,
  keys: alice,
  infer,
  publish: (receipt, digest) => published.push({ receipt, digest }),
  log: () => {},
});

let url = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/x402`;
});
after(() => server.close());

const body = { messages: [{ role: 'user', content: 'hi' }], max_tokens: 100 };
const HOLD = holdFor(2 + 4, 100, PRICE); // "hi" + "user"
const CALL = costOf(50, PER_1K); // 20 + 30 tokens

function pqVoucher(channelId: bigint, amount: bigint): string {
  const digest = voucherDigest(296n, ESCROW, { channelId, serviceNode: NODE, cumulativeAmount: amount });
  return Buffer.from(sign(hexToBytes(digest), bob.secretKey, CTX_ERC1271)).toString('base64');
}

function header(channelId: bigint, amount: bigint, signature: string): string {
  return encodeHeader({ x402Version: X402_VERSION, accepted: { scheme: SCHEME }, payload: { channelId: channelId.toString(), cumulativeAmount: amount.toString(), signature } });
}

const call = (payment?: string, b: object = body) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(payment ? { 'payment-signature': payment } : {}) }, body: JSON.stringify(b) });

// Bob signs once, ahead, for 5 holds' worth: the calls below reuse it until it runs out.
const BOB_AMOUNT = 5n * HOLD;
const bobSig = pqVoucher(1n, BOB_AMOUNT);

test('no payment: 402 with the most this call can cost, and where to pay', async () => {
  const res = await call();
  assert.equal(res.status, 402);
  const body402 = (await res.json()) as PaymentRequired;
  assert.deepEqual(decodeHeader(res.headers.get('payment-required')!), body402);
  const [req] = body402.accepts;
  assert.equal(req.scheme, 'queue-voucher');
  assert.equal(req.network, 'hedera:testnet');
  assert.equal(req.amount, HOLD.toString());
  assert.equal(req.asset, USDC);
  assert.equal(req.payTo, ALICE_ACCOUNT);
  assert.equal(req.extra.escrow, ESCROW);
  assert.equal(req.extra.serviceNode, NODE);
  assert.equal(req.extra.price, '0.002 USDC / 1k tokens');
});

test('a bad body is a 400, before any payment', async () => {
  assert.equal((await call(undefined, { prompt: 'hi' })).status, 400);
  assert.equal((await fetch(url, { method: 'POST', body: '{not json' })).status, 400);
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(url.replace('/x402', '/other'), { method: 'POST' })).status, 404);
});

test('a PQ voucher pays: answer, receipt signed by alice, charged what was used, logged to HCS', async () => {
  const res = await call(header(1n, BOB_AMOUNT, bobSig));
  assert.equal(res.status, 200);
  const out = (await res.json()) as {
    output: string; charged: string; request: OllamaRequest;
    receipt: Record<string, string> & { digest: Hex; signature: string };
  };
  assert.equal(out.output, 'echo: hi');
  assert.equal(out.charged, CALL.toString());

  const receipt: Receipt = {
    channelId: 1n, serviceNode: NODE, requestHash: textHash(JSON.stringify(out.request)), outputHash: textHash(out.output),
    modelHash: `0x${'cd'.repeat(32)}`, cumulativeAmount: CALL,
  };
  assert.equal(out.receipt.requestHash, receipt.requestHash);
  assert.equal(out.receipt.cumulativeAmount, CALL.toString());
  assert.equal(out.receipt.digest, receiptDigest(296n, ESCROW, receipt));
  assert.equal(verifyReceipt(out.receipt.digest, Buffer.from(out.receipt.signature, 'base64'), alice.publicKey), true);

  const paid = decodeHeader<VoucherResponse>(res.headers.get('payment-response')!);
  assert.equal(paid.payer, BOB_ACCOUNT);
  assert.equal(paid.extra.spent, CALL.toString());
  assert.equal(paid.extra.credit, (BOB_AMOUNT - CALL).toString());
  assert.equal(published.at(-1)!.digest, out.receipt.digest);
  assert.equal(channels.ledger.channels['1'].voucher!.amount, BOB_AMOUNT.toString());
});

test('the same voucher keeps paying until the calls add up to it; running totals grow', async () => {
  const res = await call(header(1n, BOB_AMOUNT, bobSig));
  assert.equal(res.status, 200);
  const out = (await res.json()) as { receipt: { cumulativeAmount: string } };
  assert.equal(out.receipt.cumulativeAmount, (2n * CALL).toString());
});

test('calls on one channel run one at a time: three at once are charged three times, in order', async () => {
  const before = BigInt(channels.ledger.channels['1'].spent);
  const results = await Promise.all([1, 2, 3].map(() => call(header(1n, BOB_AMOUNT, bobSig)).then((r) => r.json() as Promise<{ receipt: { cumulativeAmount: string } }>)));
  const totals = results.map((r) => BigInt(r.receipt.cumulativeAmount)).sort((a, b) => (a < b ? -1 : 1));
  assert.deepEqual(totals, [before + CALL, before + 2n * CALL, before + 3n * CALL]);
  assert.equal(channels.ledger.channels['1'].spent, (before + 3n * CALL).toString());
});

test('a call never costs more than its hold, even if the model reports more tokens', async () => {
  const before = BigInt(channels.ledger.channels['1'].spent);
  usage = { promptTokens: 5_000, outputTokens: 5_000 };
  try {
    const out = (await (await call(header(1n, BOB_AMOUNT, bobSig))).json()) as { charged: string };
    assert.equal(out.charged, HOLD.toString());
  } finally {
    usage = { promptTokens: 20, outputTokens: 30 };
  }
  assert.equal(channels.ledger.channels['1'].spent, (before + HOLD).toString());
});

test('not enough credit: 402 saying what was spent, so the buyer can sign a bigger voucher', async () => {
  const big = { ...body, max_tokens: 1024 };
  const res = await call(header(1n, BOB_AMOUNT, bobSig), big);
  assert.equal(res.status, 402);
  const out = (await res.json()) as PaymentRequired;
  assert.equal(out.error, 'insufficient_credit');
  const spent = channels.ledger.channels['1'].spent;
  assert.deepEqual((out.accepts[0] as Requirements).extra.channel, { id: '1', spent, credit: (BOB_AMOUNT - BigInt(spent)).toString() });

  // A newer voucher for more fixes it, and becomes the one kept.
  const more = BOB_AMOUNT * 3n;
  assert.equal((await call(header(1n, more, pqVoucher(1n, more)), big)).status, 200);
  assert.equal(channels.ledger.channels['1'].voucher!.amount, more.toString());
});

test('an older, smaller voucher is still accepted but never replaces the newest', async () => {
  assert.equal((await call(header(1n, BOB_AMOUNT, bobSig))).status, 200);
  assert.equal(channels.ledger.channels['1'].voucher!.amount, (BOB_AMOUNT * 3n).toString());
});

test('a voucher with a raised amount, or signed by someone else, is refused', async () => {
  const raised = await call(header(1n, BOB_AMOUNT * 100n, bobSig));
  assert.equal(raised.status, 402);
  assert.equal(((await raised.json()) as PaymentRequired).error, 'invalid_voucher');

  const digest = voucherDigest(296n, ESCROW, { channelId: 1n, serviceNode: NODE, cumulativeAmount: 1n });
  const byAlice = Buffer.from(sign(hexToBytes(digest), alice.secretKey, CTX_ERC1271)).toString('base64');
  assert.equal(((await (await call(header(1n, 1n, byAlice))).json()) as PaymentRequired).error, 'invalid_voucher');
});

test('a plain wallet pays with an ordinary EIP-712 signature', async () => {
  const amount = 10n * HOLD;
  const signature = await carol.signTypedData({ domain: escrowDomain(296n, ESCROW), types: voucherTypes, primaryType: 'Voucher', message: { channelId: 2n, serviceNode: NODE, cumulativeAmount: amount } });
  const res = await call(header(2n, amount, Buffer.from(hexToBytes(signature)).toString('base64')));
  assert.equal(res.status, 200);
  assert.equal(decodeHeader<VoucherResponse>(res.headers.get('payment-response')!).payer, carol.address);
});

test('channels for another service, another payee, closed, unknown or about to expire are refused', async () => {
  const reasons: Record<string, string> = { '3': 'wrong_service', '4': 'wrong_payee', '5': 'channel_not_open', '99': 'channel_not_open', '6': 'channel_expiring' };
  for (const [id, reason] of Object.entries(reasons)) {
    const res = await call(header(BigInt(id), HOLD, pqVoucher(BigInt(id), HOLD)));
    assert.equal(res.status, 402, id);
    assert.equal(((await res.json()) as PaymentRequired).error, reason, id);
  }
});

test('a malformed payment header is a 402 with the reason', async () => {
  const res = await call('garbage');
  assert.equal(res.status, 402);
  assert.equal(((await res.json()) as PaymentRequired).error, 'payment header is not base64 JSON');
});

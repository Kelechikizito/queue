// The provider's Hedera `exact` path in-process: a fake facilitator and a fake model, a real signed receipt.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import { namehash, type Address, type Hex } from 'viem';

import { keygen } from '../pq/slhDsa.ts';
import { Channels, Ledger, type Escrow } from './channels.ts';
import { exactReceiptId, USDC_TOKEN_ID, type ExactPayment, type Facilitator } from './exact.ts';
import type { OllamaRequest } from './ollama.ts';
import { holdFor } from './price.ts';
import { receiptDigest, textHash, verifyReceipt } from './receipt.ts';
import { createProvider, type Paid } from './server.ts';
import { decodeHeader, encodeHeader, type ExactRequirements, type ExactResponse, type PaymentRequired } from './x402.ts';

const ESCROW: Address = '0x4c109B711E59fa9ca08591873AC1469B0329DAd9';
const BOB_ACCOUNT: Address = '0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7';
const NODE = namehash('research.bob.queue.eth');
const PRICE = { per: 'call', units: 10_000n } as const;
const MODEL_HASH: Hex = `0x${'ab'.repeat(32)}`;

const bob = keygen(new Uint8Array(48).fill(2));
const noChain: Escrow = { channelOf: async () => { throw new Error('no channels here'); }, pqKeyOf: async () => null, verifyWallet: async () => false };

/** The fake facilitator: a payload is valid when it says `ok`; settling it returns a transaction id. */
const settled: string[] = [];
let settleWorks = true;
const facilitator: Facilitator = {
  verify: async (payment) => (payment.payload.transaction === 'ok' ? { isValid: true, payer: '0.0.777' } : { isValid: false, invalidReason: 'invalid_exact_hedera_payload_signature_invalid' }),
  settle: async () => {
    if (!settleWorks) return { success: false, errorReason: 'transaction_failed', transaction: '' };
    const tx = `0.0.5005@1764900000.00000000${settled.length}`;
    settled.push(tx);
    return { success: true, payer: '0.0.777', transaction: tx };
  },
};

let modelRuns = 0;
let modelFails = false;
const published: { digest: Hex; paid?: Paid }[] = [];
const service = {
  name: 'research.bob.queue.eth', node: NODE, payee: BOB_ACCOUNT, escrow: ESCROW, chainId: 296n, usdc: '0x0000000000000000000000000000000000068cDa' as Address,
  price: PRICE as { per: 'call' | '1k tokens'; units: bigint }, priceText: '0.01 USDC / call', model: 'research/v1', modelHash: MODEL_HASH, url: 'http://localhost:4022/x402',
};
const server = createProvider({
  service,
  channels: new Channels(service, noChain, new Ledger(null)),
  keys: bob,
  infer: async (r: OllamaRequest) => {
    modelRuns++;
    if (modelFails) throw new Error('model down');
    return { text: `answer: ${r.messages.at(-1)!.content}`, promptTokens: 10, outputTokens: 10 };
  },
  exact: { facilitator, payTo: '0.0.6006', feePayer: '0.0.5005' },
  publish: (_receipt, digest, _charged, paid) => published.push({ digest, paid }),
  log: () => {},
});

let url = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/x402`;
});
after(() => server.close());

const body = { messages: [{ role: 'user', content: 'why is the sky blue?' }] };
const post = (payment?: string) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(payment ? { 'payment-signature': payment } : {}) }, body: JSON.stringify(body) });

/** What an x402 client sends: the terms it accepted and its signed transfer. */
const pay = (accepted: ExactRequirements, transaction = 'ok'): string =>
  encodeHeader({ x402Version: 2, accepted, payload: { transaction } } satisfies ExactPayment);

async function quote(): Promise<ExactRequirements> {
  const res = await post();
  assert.equal(res.status, 402);
  const out = (await res.json()) as PaymentRequired;
  const exact = out.accepts.find((a) => a.scheme === 'exact') as ExactRequirements;
  assert.ok(exact, 'the 402 offers exact');
  return exact;
}

test('the 402 offers exact next to queue-voucher: USDC by token id, to the account id, fee paid by the facilitator', async () => {
  const res = await post();
  const out = (await res.json()) as PaymentRequired;
  assert.deepEqual(out.accepts.map((a) => a.scheme), ['queue-voucher', 'exact']);
  const exact = out.accepts[1] as ExactRequirements;
  assert.equal(exact.network, 'hedera:testnet');
  assert.equal(exact.asset, USDC_TOKEN_ID);
  assert.equal(exact.amount, holdFor(0, 0, PRICE).toString()); // per call: the price
  assert.equal(exact.payTo, '0.0.6006');
  assert.equal(exact.extra.feePayer, '0.0.5005');
  assert.equal(exact.extra.serviceNode, NODE);
});

test('a valid transfer pays: settled before the model runs, then a receipt naming that payment, for the price', async () => {
  const before = settled.length;
  const res = await post(pay(await quote()));
  assert.equal(res.status, 200);
  assert.equal(settled.length, before + 1);

  const out = (await res.json()) as { output: string; charged: string; request: OllamaRequest; receipt: Record<string, string> & { digest: Hex; signature: string } };
  assert.equal(out.charged, '10000');
  assert.equal(out.receipt.channelId, exactReceiptId(settled.at(-1)!).toString());
  assert.equal(out.receipt.cumulativeAmount, '10000');
  const digest = receiptDigest(296n, ESCROW, {
    channelId: exactReceiptId(settled.at(-1)!), serviceNode: NODE, requestHash: textHash(JSON.stringify(out.request)), outputHash: textHash(out.output), modelHash: MODEL_HASH, cumulativeAmount: 10_000n,
  });
  assert.equal(out.receipt.digest, digest);
  assert.equal(verifyReceipt(digest, Buffer.from(out.receipt.signature, 'base64'), bob.publicKey), true);

  const paid = decodeHeader<ExactResponse>(res.headers.get('payment-response')!);
  assert.equal(paid.payer, '0.0.777');
  assert.equal(paid.transaction, settled.at(-1));
  assert.deepEqual(published.at(-1), { digest, paid: { scheme: 'exact', payer: '0.0.777', transaction: settled.at(-1) } });
});

test('a buyer cannot name its own price or payee: changed terms are refused before the facilitator is asked', async () => {
  const terms = await quote();
  const runs = modelRuns;
  for (const accepted of [{ ...terms, amount: '1' }, { ...terms, payTo: '0.0.1' }, { ...terms, asset: '0.0.0' }, { ...terms, extra: { ...terms.extra, feePayer: '0.0.2' } }]) {
    const res = await post(pay(accepted));
    assert.equal(res.status, 402);
    assert.match(((await res.json()) as PaymentRequired).error!, /terms_changed|fee_payer_changed/);
  }
  assert.equal(modelRuns, runs);
});

test('a transfer the facilitator rejects, or fails to settle, runs nothing', async () => {
  const terms = await quote();
  const runs = modelRuns;
  const bad = await post(pay(terms, 'forged'));
  assert.equal(bad.status, 402);
  assert.equal(((await bad.json()) as PaymentRequired).error, 'invalid_exact_hedera_payload_signature_invalid');

  settleWorks = false;
  try {
    const res = await post(pay(terms));
    assert.equal(res.status, 402);
    assert.equal(((await res.json()) as PaymentRequired).error, 'transaction_failed');
  } finally {
    settleWorks = true;
  }
  assert.equal(modelRuns, runs);
});

test('the price is read per request: after a re-price the 402 asks the new amount and the old terms are refused', async () => {
  const old = await quote();
  service.price = { per: 'call', units: 15_000n };
  service.priceText = '0.015 USDC / call';
  try {
    const now = await quote();
    assert.equal(now.amount, '15000');
    assert.equal(now.extra.price, '0.015 USDC / call');
    assert.equal((await post(pay(old))).status, 402);
    assert.equal((await post(pay(now))).status, 200);
  } finally {
    service.price = PRICE;
    service.priceText = '0.01 USDC / call';
  }
});

test('if the work fails after settling, the call errors and nothing is published', async () => {
  const count = published.length;
  modelFails = true;
  try {
    assert.equal((await post(pay(await quote()))).status, 500);
  } finally {
    modelFails = false;
  }
  assert.equal(published.length, count);
});

test('a malformed exact header is a 402 with the reason', async () => {
  const res = await post(encodeHeader({ x402Version: 1, accepted: { scheme: 'exact' }, payload: {} }));
  assert.equal(res.status, 402);
  assert.equal(((await res.json()) as PaymentRequired).error, 'x402Version must be 2');
});

test('the same question paid twice gets two receipts, one per payment', async () => {
  const a = (await (await post(pay(await quote()))).json()) as { receipt: { digest: Hex; channelId: string } };
  const b = (await (await post(pay(await quote()))).json()) as { receipt: { digest: Hex; channelId: string } };
  assert.notEqual(a.receipt.channelId, b.receipt.channelId);
  assert.notEqual(a.receipt.digest, b.receipt.digest);
});

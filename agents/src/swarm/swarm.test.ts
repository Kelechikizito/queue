// The swarm end to end, in-process: carol (a plain wallet) pays bob's research service; bob's swarm buys the work
// from alice's model service with his PQ vouchers; every receipt is checked on both legs. Real servers, real
// SLH-DSA and ECDSA, a fake chain and a fake model.

import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import { bytesToHex, namehash, recoverAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { BuyerClient } from '../buyer/client.ts';
import { lookupService, type ServiceInfo } from '../buyer/lookup.ts';
import { pqSigner, TabBook, walletSigner, type Tab } from '../buyer/tab.ts';
import { keygen } from '../pq/slhDsa.ts';
import { Channels, Ledger, OPEN, type ChannelInfo, type Escrow } from '../provider/channels.ts';
import type { Answer, Infer, OllamaRequest } from '../provider/ollama.ts';
import { parsePrice } from '../provider/price.ts';
import type { Receipt } from '../provider/receipt.ts';
import { createProvider } from '../provider/server.ts';
import { parsePlan, PLAN_PROMPT, research, saleMessage, swarmHash, swarmInfer, WRITE_PROMPT, type Member, type Work } from './research.ts';

const ESCROW: Address = '0x4c109B711E59fa9ca08591873AC1469B0329DAd9';
const USDC: Address = '0x0000000000000000000000000000000000068cDa';
const ALICE: Address = '0x02B6cC30dF2e3d1F3A64f5C220e958542706069E';
const BOB: Address = '0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7';
const MODEL = 'llama-3b.alice.queue.eth';
const RESEARCH = 'research.bob.queue.eth';
const NET = { escrow: ESCROW, chainId: 296n, usdc: USDC };
const NOW = 1_800_000_000;

const alice = keygen(new Uint8Array(48).fill(1));
const bob = keygen(new Uint8Array(48).fill(2));
const carol = privateKeyToAccount('0x59c6995e998f97a0a0c2c7f0f1e4f0c8a4e5c7b1f4b3a2d1c0b9a8f7e6d5c4b3');

test('parsePlan: a JSON list anywhere in the text, at most 3; else the question itself', () => {
  assert.deepEqual(parsePlan('Sure:\n["What is A?", "What is B?"]', 'Q'), ['What is A?', 'What is B?']);
  assert.deepEqual(parsePlan('["a","b","c","d"]', 'Q'), ['a', 'b', 'c']);
  assert.deepEqual(parsePlan('["", 3, "ok"]', 'Q'), ['ok']);
  assert.deepEqual(parsePlan('no list here', 'Q'), ['Q']);
  assert.deepEqual(parsePlan('[broken', 'Q'), ['Q']);
});

test('research: plan, one note per sub-question, then the write-up; cost is what the calls were charged', async () => {
  const asked: string[] = [];
  const member: Member = {
    name: MODEL,
    ask: async (body) => {
      const [sys, user] = body.messages;
      asked.push(sys.content);
      const output = sys.content === PLAN_PROMPT ? '["one?", "two?"]' : `answer to ${user.content.slice(0, 20)}`;
      return { output, charged: 100n, tokens: 50, digest: `0x${'00'.repeat(31)}${asked.length.toString(16).padStart(2, '0')}` as Hex };
    },
  };
  const w = await research('Big question?', 400, { planner: member, worker: member, writer: member });
  assert.equal(w.steps.length, 4);
  assert.deepEqual(w.steps.map((s) => s.step), ['plan', 'note', 'note', 'write']);
  assert.equal(w.cost, 400n);
  assert.equal(w.tokens, 200);
  assert.equal(asked.at(-1), WRITE_PROMPT);
  assert.match(w.text, /^answer to Question: Big/);
});

test('the swarm hash changes with its members', () => {
  assert.notEqual(swarmHash([MODEL]), swarmHash(['other.alice.queue.eth']));
});

// ---- The whole chain: carol → bob's research → alice's model ----

const chain: Record<string, ChannelInfo> = {
  '1': { buyer: BOB, expiresAt: NOW + 86_400, status: OPEN, payee: ALICE, serviceNode: namehash(MODEL), deposit: 200_000n },
  '2': { buyer: carol.address, expiresAt: NOW + 86_400, status: OPEN, payee: BOB, serviceNode: namehash(RESEARCH), deposit: 500_000n },
};
const escrow: Escrow = {
  channelOf: async (id) => chain[id.toString()],
  pqKeyOf: async (buyer) => (buyer === BOB ? bob.publicKey : null),
  verifyWallet: async (buyer, digest, signature) => (await recoverAddress({ hash: digest, signature })) === buyer,
};

/** alice's fake model: a plan when asked to plan, else a short answer. 30 + 20 tokens. */
const model: Infer = async (r: OllamaRequest): Promise<Answer> => ({
  text: r.messages[0].content === PLAN_PROMPT ? '["Why A?", "Why B?"]' : `about: ${r.messages.at(-1)!.content.slice(0, 40)}`,
  promptTokens: 30,
  outputTokens: 20,
});

function server(name: string, payee: Address, keys: typeof alice, price: string, modelName: string, modelHash: Hex, infer: Infer, publish: (r: Receipt, d: Hex) => void) {
  const service = { name, node: namehash(name), payee, escrow: ESCROW, chainId: 296n };
  const channels = new Channels(service, escrow, new Ledger(null), () => NOW);
  return createProvider({
    service: { ...service, usdc: USDC, price: parsePrice(price), priceText: price, model: modelName, modelHash, url: 'http://localhost/x402' },
    channels, keys, infer, publish, log: () => {},
  });
}

async function listen(s: Server): Promise<string> {
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/x402`;
}

const tab = (service: string, payee: Address, deposit: bigint): Tab => ({
  service, serviceNode: namehash(service), payee, escrow: ESCROW, chainId: '296', deposit: deposit.toString(),
  expiresAt: NOW + 86_400, opened: '0x', spent: '0', receipts: [],
});

const aliceDigests: Hex[] = [];
const sales: { line: string; work: Work; receipt: Receipt }[] = [];
const servers: Server[] = [];
let aliceInfo: ServiceInfo;
let bobInfo: ServiceInfo;

before(async () => {
  const aliceServer = server(MODEL, ALICE, alice, '0.002 USDC / 1k tokens', 'llama3.2:3b', `0x${'cd'.repeat(32)}`, model, (_r, d) => aliceDigests.push(d));
  servers.push(aliceServer);
  const aliceUrl = await listen(aliceServer);

  const records: Record<string, Record<string, string>> = {
    [MODEL]: { 'agent-endpoint[x402]': aliceUrl, 'queue.price': '0.002 USDC / 1k tokens', 'queue.model': 'llama3.2:3b' },
    'alice.queue.eth': { 'queue.pq-scheme': 'slh-dsa-sha2-128s', 'queue.pq-pubkey': bytesToHex(alice.publicKey) },
    [RESEARCH]: { 'agent-endpoint[x402]': '', 'queue.price': '0.01 USDC / call', 'queue.model': `research/v1 via ${MODEL}` },
    'bob.queue.eth': { 'queue.pq-scheme': 'slh-dsa-sha2-128s', 'queue.pq-pubkey': bytesToHex(bob.publicKey) },
  };
  const ens = {
    text: async (n: string, k: string) => records[n]?.[k] ?? null,
    address: async (n: string) => (n === MODEL ? ALICE : n === RESEARCH ? BOB : null),
  };
  aliceInfo = await lookupService(MODEL, ens);

  // bob's swarm, buying from alice on channel 1.
  const bobBook = new TabBook(null);
  bobBook.tabs['1'] = tab(MODEL, ALICE, 200_000n);
  const toAlice = new BuyerClient(aliceInfo, NET, bobBook, pqSigner(bob.secretKey));
  const member: Member = {
    name: MODEL,
    ask: async (body) => {
      const r = await toAlice.call(1n, body);
      return { output: r.output, charged: r.charged, tokens: r.tokens, digest: r.receipt.digest };
    },
  };
  const work = new Map<Hex, Work>();
  const bobServer = server(RESEARCH, BOB, bob, '0.01 USDC / call', `research/v1 via ${MODEL}`, swarmHash([MODEL]), swarmInfer({ planner: member, worker: member, writer: member }, work), (receipt, digest) => {
    const w = work.get(receipt.requestHash)!;
    sales.push({ line: saleMessage(RESEARCH, receipt, digest, 10_000n, w), work: w, receipt });
  });
  servers.push(bobServer);
  records[RESEARCH]['agent-endpoint[x402]'] = await listen(bobServer);
  bobInfo = await lookupService(RESEARCH, ens);
});
after(() => servers.forEach((s) => s.close()));

test('carol pays bob 0.01 USDC a question with a plain wallet; bob buys the work from alice and keeps the margin', async () => {
  const carolBook = new TabBook(null);
  carolBook.tabs['2'] = tab(RESEARCH, BOB, 500_000n);
  const toBob = new BuyerClient(bobInfo, NET, carolBook, walletSigner(carol));

  const terms = await toBob.quote({ messages: [{ role: 'user', content: 'Why?' }], max_tokens: 400 });
  assert.equal(terms.amount, '10000');

  for (const n of [1, 2]) {
    const r = await toBob.call(2n, { messages: [{ role: 'user', content: `Question ${n}?` }], max_tokens: 400 });
    assert.equal(r.charged, 10_000n); // flat price per call
    assert.equal(r.spent, BigInt(n) * 10_000n);
    assert.match(r.output, /^about: Question: Question/);
  }

  // Each sale bought 4 calls from alice (plan, 2 notes, write-up), each with a receipt alice signed and logged.
  assert.equal(sales.length, 2);
  for (const s of sales) {
    assert.equal(s.work.steps.length, 4);
    assert.ok(s.work.cost > 0n && s.work.cost < 10_000n, `cost ${s.work.cost}`);
    for (const d of s.work.steps.map((x) => x.digest)) assert.ok(aliceDigests.includes(d));
    const line = JSON.parse(s.line);
    assert.equal(line.revenue, '10000');
    assert.equal(line.cost, s.work.cost.toString());
    assert.ok(Buffer.byteLength(s.line) <= 1024, `HCS line is ${Buffer.byteLength(s.line)} bytes`);
  }
  // carol's receipts are bob's, for bob's swarm, and her tab matches.
  assert.equal(carolBook.tabs['2'].receipts.length, 2);
  assert.equal(carolBook.tabs['2'].receipts[0].modelHash, swarmHash([MODEL]));
});

test('a swarm line with 5 bought receipts still fits one HCS message, also when paid with exact', () => {
  const digest = `0x${'ab'.repeat(32)}` as Hex;
  const receipt: Receipt = { channelId: 123_456n, serviceNode: digest, requestHash: digest, outputHash: digest, modelHash: digest, cumulativeAmount: 99_999_999_999n };
  const w: Work = { text: '', tokens: 0, cost: 123_456n, steps: Array(5).fill({ step: 'note', service: MODEL, charged: 1n, digest }) };
  assert.ok(Buffer.byteLength(saleMessage(RESEARCH, receipt, digest, 10_000n, w)) <= 1024);
  const paid = { scheme: 'exact', payer: '0.0.123456789', transaction: '0.0.123456789@1764900000.123456789' } as const;
  const line = saleMessage(RESEARCH, { ...receipt, channelId: 0n }, digest, 10_000n, w, paid);
  assert.equal(JSON.parse(line).paid.tx, paid.transaction);
  assert.ok(Buffer.byteLength(line) <= 1024, `HCS line is ${Buffer.byteLength(line)} bytes`);
});

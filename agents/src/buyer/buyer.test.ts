// The buyer against the real provider server, in-process: a fake chain and model, real SLH-DSA vouchers and
// receipts. Then providers that cheat in each way the buyer must catch.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';

import { bytesToHex, namehash, type Address, type Hex } from 'viem';

import { keygen } from '../pq/slhDsa.ts';
import { Channels, Ledger, OPEN, type ChannelInfo, type Escrow } from '../provider/channels.ts';
import type { Answer, OllamaRequest } from '../provider/ollama.ts';
import { holdFor } from '../provider/price.ts';
import { createProvider } from '../provider/server.ts';
import { encodeHeader } from '../provider/x402.ts';
import { BuyerClient, type Body } from './client.ts';
import { findOnTopic } from './hcs.ts';
import { lookupService, type ServiceInfo } from './lookup.ts';
import { pqSigner, ProviderError, TabBook, type Tab } from './tab.ts';

const ESCROW: Address = '0x4c109B711E59fa9ca08591873AC1469B0329DAd9';
const USDC: Address = '0x0000000000000000000000000000000000068cDa';
const ALICE_ACCOUNT: Address = '0x02B6cC30dF2e3d1F3A64f5C220e958542706069E';
const BOB_ACCOUNT: Address = '0x0000000000000000000000000000000000000B0b';
const NAME = 'llama-3b.alice.queue.eth';
const NODE = namehash(NAME);
const PRICE = { per: '1k tokens', units: 2_000n } as const;
const DEPOSIT = 500_000n;
const NOW = 1_800_000_000;
const NET = { escrow: ESCROW, chainId: 296n, usdc: USDC };

const alice = keygen(new Uint8Array(48).fill(1));
const bob = keygen(new Uint8Array(48).fill(2));
const mallory = keygen(new Uint8Array(48).fill(3));
const bobSigner = pqSigner(bob.secretKey);

/** What ENS says about alice's service. */
const records: Record<string, Record<string, string>> = {
  [NAME]: {
    'agent-endpoint[x402]': 'http://placeholder/x402',
    'queue.price': '0.002 USDC / 1k tokens',
    'queue.model': 'llama3.2:3b',
    'queue.hcs-topic': '0.0.11740177',
  },
  'alice.queue.eth': { 'queue.pq-scheme': 'slh-dsa-sha2-128s', 'queue.pq-pubkey': bytesToHex(alice.publicKey) },
};
const ens = {
  text: async (name: string, key: string) => records[name]?.[key] ?? null,
  address: async (name: string) => (name === NAME ? ALICE_ACCOUNT : null),
};

const chain: Record<string, ChannelInfo> = {};
const escrow: Escrow = {
  channelOf: async (id) => chain[id.toString()],
  pqKeyOf: async (buyer) => (buyer === BOB_ACCOUNT ? bob.publicKey : null),
  verifyWallet: async () => false,
};

const infer = async (r: OllamaRequest): Promise<Answer> => ({ text: `echo: ${r.messages.at(-1)!.content}`, promptTokens: 20, outputTokens: 30 });

/** A provider for alice's service, signing receipts with `keys` and paid to `payee`. */
function provider(keys = alice, payee = ALICE_ACCOUNT, published: Hex[] = []) {
  const service = { name: NAME, node: NODE, payee, escrow: ESCROW, chainId: 296n };
  const channels = new Channels(service, escrow, new Ledger(null), () => NOW);
  const server = createProvider({
    service: { ...service, usdc: USDC, price: PRICE, priceText: '0.002 USDC / 1k tokens', model: 'llama3.2:3b', modelHash: `0x${'cd'.repeat(32)}`, url: 'http://localhost/x402' },
    channels,
    keys,
    infer,
    publish: (_r, digest) => published.push(digest),
    log: () => {},
  });
  return { server, channels, published };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/x402`;
}

let nextChannel = 1n;
/** A channel bob opened on the fake escrow, and his tab for it. */
function openTab(book: TabBook, deposit = DEPOSIT): bigint {
  const id = nextChannel++;
  chain[id.toString()] = { buyer: BOB_ACCOUNT, expiresAt: NOW + 86_400, status: OPEN, payee: ALICE_ACCOUNT, serviceNode: NODE, deposit };
  const tab: Tab = {
    service: NAME, serviceNode: NODE, payee: ALICE_ACCOUNT, escrow: ESCROW, chainId: '296',
    deposit: deposit.toString(), expiresAt: NOW + 86_400, opened: '0x', spent: '0', receipts: [],
  };
  book.tabs[id.toString()] = tab;
  return id;
}

const body = (content: string): Body => ({ messages: [{ role: 'user', content }], max_tokens: 100 });

const honest = provider();
let info: ServiceInfo;
const servers: Server[] = [honest.server];

before(async () => {
  records[NAME]['agent-endpoint[x402]'] = await listen(honest.server);
  info = await lookupService(NAME, ens);
});
after(() => servers.forEach((s) => s.close()));

async function withProvider(p: ReturnType<typeof provider>): Promise<ServiceInfo> {
  servers.push(p.server);
  return { ...info, endpoint: await listen(p.server) };
}

test('lookup: payee, price, model, endpoint and topic from the service; the receipt key from the operator', () => {
  assert.equal(info.payee, ALICE_ACCOUNT);
  assert.equal(info.node, NODE);
  assert.deepEqual(info.price, PRICE);
  assert.equal(info.model, 'llama3.2:3b');
  assert.equal(info.hcsTopic, '0.0.11740177');
  assert.equal(info.operator, 'alice.queue.eth');
  assert.deepEqual(info.operatorKey, alice.publicKey);
});

test('lookup refuses a name that is missing what a payment needs', async () => {
  await assert.rejects(lookupService('nothing.alice.queue.eth', ens), /no Hedera address/);
  const noKey = { ...ens, text: async (n: string, k: string) => (k === 'queue.pq-pubkey' ? '0x1234' : ens.text(n, k)) };
  await assert.rejects(lookupService(NAME, noKey), /32-byte key/);
  const noScheme = { ...ens, text: async (n: string, k: string) => (k === 'queue.pq-scheme' ? null : ens.text(n, k)) };
  await assert.rejects(lookupService(NAME, noScheme), /no SLH-DSA key/);
});

test('quote: the 402 matches ENS', async () => {
  const client = new BuyerClient(info, NET, new TabBook(null), bobSigner);
  const req = await client.quote(body('hi'));
  assert.equal(req.payTo, ALICE_ACCOUNT);
  assert.equal(BigInt(req.amount), holdFor(2 + 4, 100, PRICE));
});

test('quote: a 402 asking to pay someone else, or at another price, is refused', async () => {
  const elsewhere = await withProvider(provider(alice, BOB_ACCOUNT));
  await assert.rejects(new BuyerClient(elsewhere, NET, new TabBook(null), bobSigner).quote(body('hi')), /payTo/);
  const pricier = { ...info, price: { per: '1k tokens', units: 1_000n } as const };
  await assert.rejects(new BuyerClient(pricier, NET, new TabBook(null), bobSigner).quote(body('hi')), /price/);
  const otherEscrow = { ...NET, escrow: BOB_ACCOUNT };
  await assert.rejects(new BuyerClient(info, otherEscrow, new TabBook(null), bobSigner).quote(body('hi')), /escrow/);
});

test('a re-price is followed only when ENS shows it: the client reads ENS once more, then pays the new price', async () => {
  // The client last read 0.001; the service (and ENS, now) say 0.002.
  const stale = { ...info, price: { per: '1k tokens', units: 1_000n } as const, priceText: '0.001 USDC / 1k tokens' };
  const follows = new BuyerClient(stale, NET, new TabBook(null), bobSigner, fetch, async () => info);
  assert.equal(BigInt((await follows.quote(body('hi'))).amount), holdFor(2 + 4, 100, PRICE));
  assert.deepEqual(follows.info.price, PRICE);

  // ENS still says the old price: the 402's price is never paid.
  const stuck = new BuyerClient(stale, NET, new TabBook(null), bobSigner, fetch, async () => stale);
  await assert.rejects(stuck.quote(body('hi')), /price/);

  // ENS changed more than the price: refused, whatever the price.
  const moved = new BuyerClient(stale, NET, new TabBook(null), bobSigner, fetch, async () => ({ ...info, payee: BOB_ACCOUNT }));
  await assert.rejects(moved.quote(body('hi')), /changed more than its price/);
});

test('three paid calls: each receipt is alice\'s, totals add up, the voucher stays one hold ahead', async () => {
  const book = new TabBook(null);
  const id = openTab(book);
  const client = new BuyerClient(info, NET, book, bobSigner);
  const hold = holdFor(Buffer.byteLength('question 1') + 4, 100, PRICE);
  let total = 0n;
  for (const n of [1, 2, 3]) {
    const r = await client.call(id, body(`question ${n}`));
    assert.equal(r.output, `echo: question ${n}`);
    assert.equal(r.charged, 100n); // 50 tokens at 2 units each
    total += r.charged;
    assert.equal(r.spent, total);
    assert.equal(BigInt(book.tabs[id.toString()].voucher!.amount), total - r.charged + hold);
  }
  const tab = book.tabs[id.toString()];
  assert.equal(tab.receipts.length, 3);
  assert.deepEqual(honest.published.slice(-3), tab.receipts.map((r) => r.digest));
  // The provider holds the same newest voucher and the same spending.
  const kept = honest.channels.ledger.channels[id.toString()];
  assert.equal(kept.spent, tab.spent);
  assert.equal(kept.voucher!.amount, tab.voucher!.amount);
});

test('the buyer saves its tab, and picks the newest open channel with time left', () => {
  const book = new TabBook(null);
  const a = openTab(book);
  const b = openTab(book);
  assert.equal(book.current(NAME, NOW, 60)![0], b);
  book.tabs[b.toString()].closed = '0xabc';
  assert.equal(book.current(NAME, NOW, 60)![0], a);
  assert.equal(book.current(NAME, NOW + 86_400, 60), null);
  assert.equal(book.current('other.alice.queue.eth', NOW, 60), null);
});

test('a receipt signed by any other key is refused, and nothing is counted', async () => {
  const fake = await withProvider(provider(mallory));
  const book = new TabBook(null);
  const id = openTab(book);
  await assert.rejects(new BuyerClient(fake, NET, book, bobSigner).call(id, body('hi')), /not signed by the operator/);
  assert.equal(book.tabs[id.toString()].spent, '0');
});

/** Fetch through the honest provider, then change its answer. */
const tampered = (edit: (a: Record<string, any>) => void): typeof fetch => async (url, init) => {
  const res = await fetch(url, init);
  if (res.status !== 200) return res;
  const a = await res.json();
  edit(a);
  return new Response(JSON.stringify(a), { status: 200, headers: res.headers });
};

test('a changed answer, a different request, or an overcharge is caught', async () => {
  const cases: [string, (a: Record<string, any>) => void, RegExp][] = [
    ['output', (a) => { a.output += ' (edited)'; }, /another answer/],
    ['request', (a) => { a.request.options.num_predict = 1024; }, /different request/],
    ['charge', (a) => { a.charged = '150'; }, /receipt total/],
    ['over the hold', (a) => { a.charged = '999999'; }, /more than the hold/],
    ['model', (a) => { a.request.model = 'llama3.3:70b'; }, /different request/],
  ];
  for (const [what, edit, error] of cases) {
    const book = new TabBook(null);
    const id = openTab(book);
    const client = new BuyerClient(info, NET, book, bobSigner, tampered(edit));
    await assert.rejects(client.call(id, body('hi')), error, what);
    assert.equal(book.tabs[id.toString()].spent, '0', what);
  }
});

test('a provider claiming more spent than its receipts show is caught', async () => {
  const book = new TabBook(null);
  const id = openTab(book);
  const liar: typeof fetch = async () => {
    const req = {
      x402Version: 2, error: 'insufficient_credit', resource: {},
      accepts: [{
        scheme: 'queue-voucher', network: 'hedera:testnet', amount: '1', asset: USDC, payTo: ALICE_ACCOUNT, maxTimeoutSeconds: 300,
        extra: { escrow: ESCROW, chainId: 296, service: NAME, serviceNode: NODE, price: '0.002 USDC / 1k tokens', closeMarginSeconds: 900, channel: { id: id.toString(), spent: '5000', credit: '0' } },
      }],
    };
    return new Response(JSON.stringify(req), { status: 402, headers: { 'payment-required': encodeHeader(req) } });
  };
  await assert.rejects(new BuyerClient(info, NET, book, bobSigner, liar).call(id, body('hi')), /says 5000 spent, its receipts add up to 0/);
});

test('a call the deposit can\'t cover is stopped before anything is signed', async () => {
  const book = new TabBook(null);
  const id = openTab(book, 100n);
  await assert.rejects(new BuyerClient(info, NET, book, bobSigner).call(id, body('hi')), ProviderError);
  assert.equal(book.tabs[id.toString()].voucher, undefined);
});

test('findOnTopic: finds receipt digests in HCS messages from the mirror node', async () => {
  const d1 = `0x${'11'.repeat(32)}` as Hex;
  const d2 = `0x${'22'.repeat(32)}` as Hex;
  const msg = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64');
  const mirror: typeof fetch = async () =>
    new Response(JSON.stringify({
      messages: [
        { message: msg({ v: 1, receipt: d1 }), sequence_number: 7, consensus_timestamp: '1.2' },
        { message: msg('not json'), sequence_number: 6, consensus_timestamp: '1.1' },
      ],
    }));
  const found = await findOnTopic('0.0.1', [d1, d2], 100, mirror);
  assert.equal(found.size, 1);
  assert.equal(found.get(d1)!.sequence, 7);
});

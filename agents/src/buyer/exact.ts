// An outside agent's way in: pay a Queue service per call with Hedera's standard x402 `exact` scheme, using only
// the stock x402 client (@x402/core + @x402/hedera), an ordinary Hedera account with USDC, and ENS. No channel,
// no Queue code needed to pay. The checks before paying are the point of this file, and the quickstart copies them:
//
//   1. look the service up by name in ENS: who gets paid, the price, the key that signs its receipts
//   2. POST without paying → 402; the `exact` offer must pay ENS's account (by EVM address), at ENS's price
//   3. sign the USDC transfer, POST again; the facilitator settles it, the answer comes back
//   4. the receipt must be signed by the operator's key in ENS, for this request, this answer and this amount
//
//   cd agents && node src/buyer/exact.ts <buyer> <service name> ["question"]
//   e.g.  node src/buyer/exact.ts carol research.bob.queue.eth "How do payment channels work?"
//
// <buyer> is a plain wallet in agents/.keys/<buyer>-wallet.json whose Hedera account holds USDC (make wallet).

import { mkdirSync, writeFileSync } from 'node:fs';

import { x402Client, x402HTTPClient } from '@x402/core/client';
import { createClientHederaSigner, PrivateKey } from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/client';
import { createPublicClient, http as rpc, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';

import { sepoliaClient } from '../ens/hederaAddress.ts';
import { loadWalletKey } from '../keys.ts';
import { ESCROW } from '../provider/chain.ts';
import { exactReceiptId, USDC_TOKEN_ID } from '../provider/exact.ts';
import { accountIdOf, MIRROR } from '../provider/hcs.ts';
import { buildRequest } from '../provider/ollama.ts';
import { holdFor, parsePrice, samePrice } from '../provider/price.ts';
import { receiptDigest, textHash, verifyReceipt } from '../provider/receipt.ts';
import { EXACT, NETWORK, type ExactRequirements } from '../provider/x402.ts';
import { ensReaders, lookupService } from './lookup.ts';

const linkedLine = (v: boolean | null | undefined) =>
  v ? 'the payee is a linked account the account itself confirms ✓' : v === false ? 'NOT confirmed: the operator lists another account, or the proof fails' : 'none listed';
const hederaReader = () => createPublicClient({ chain: hederaTestnet, transport: rpc(process.env.HEDERA_RPC_URL ?? 'https://testnet.hashio.io/api') }) as PublicClient;

const [buyer, serviceName, question = 'How do payment channels make many small payments cheap?'] = process.argv.slice(2);
if (!buyer || !serviceName) throw new Error('usage: node src/buyer/exact.ts <buyer> <service name> ["question"]');

// 1. ENS.
const info = await lookupService(serviceName, ensReaders(sepoliaClient(process.env.SEPOLIA_RPC_URL)), hederaReader());
console.log(`1. ${info.name}: ${info.priceText}, pays ${info.payee}, receipts signed by ${info.operator}`);
console.log(`   ENSIP-31 payment preference: ${info.prefersUsdc ? 'USDC on Hedera testnet ✓' : info.prefersUsdc === false ? 'does not list USDC on Hedera' : 'none set'}`);
console.log(`   ENSIP-28 linked account: ${linkedLine(info.linkedAccount)}`);
// A name that lists its accounts but not this payee is pointing money somewhere it doesn't vouch for: don't pay.
if (info.linkedAccount === false) throw new Error(`${info.operator} does not confirm ${info.payee} as its account (ENSIP-28): not paying`);

// 2. The 402, checked against ENS.
const body = { messages: [{ role: 'user' as const, content: question }], max_tokens: 400 };
const post = (headers: Record<string, string> = {}) =>
  fetch(info.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(300_000) });

const key = loadWalletKey(buyer);
const accountId = await accountIdOf(privateKeyToAccount(key).address);
const signer = createClientHederaSigner(accountId, PrivateKey.fromStringECDSA(key.slice(2)), { network: NETWORK });
const http = new x402HTTPClient(new x402Client().register(NETWORK, new ExactHederaScheme(signer)));

const first = await post();
if (first.status !== 402) throw new Error(`expected 402, got ${first.status}`);
const required = http.getPaymentRequiredResponse((h) => first.headers.get(h), await first.json());
const offer = required.accepts.find((a) => a.scheme === EXACT && a.network === NETWORK) as ExactRequirements | undefined;
if (!offer) throw new Error(`${info.name} doesn't take ${EXACT} on ${NETWORK}`);

const payToEvm = ((await (await fetch(`${MIRROR}/api/v1/accounts/${offer.payTo}`)).json()) as { evm_address?: string }).evm_address;
const { request, promptBytes } = buildRequest(info.model, body);
const most = holdFor(promptBytes, request.options.num_predict, info.price);
const wrong =
  payToEvm?.toLowerCase() !== info.payee.toLowerCase() ? `payTo ${offer.payTo} is ${payToEvm}, ENS says ${info.payee}`
  : offer.asset !== USDC_TOKEN_ID ? `asset ${offer.asset}`
  : offer.extra.serviceNode !== info.node ? 'serviceNode'
  : !samePrice(parsePrice(offer.extra.price), info.price) ? `price ${offer.extra.price}, ENS says ${info.priceText}`
  : BigInt(offer.amount) > most ? `amount ${offer.amount}, ENS's price gives at most ${most}`
  : null;
if (wrong) throw new Error(`the 402 doesn't match ${info.name} in ENS: ${wrong}`);
console.log(`2. 402 matches ENS: ${offer.amount} USDC units to ${offer.payTo}, fee paid by ${offer.extra.feePayer}`);

// 3. Pay: the client signs a USDC transfer from our account; the provider's facilitator settles it.
const payload = await http.createPaymentPayload({ ...required, accepts: [offer] });
const t = performance.now();
const paid = await post(http.encodePaymentSignatureHeader(payload));
const text = await paid.text();
if (paid.status !== 200) throw new Error(`provider answered ${paid.status}: ${text.slice(0, 300)}`);
const settled = http.getPaymentSettleResponse((h) => paid.headers.get(h));
const answer = JSON.parse(text) as { output: string; charged: string; request: unknown; receipt: Record<string, string> };
console.log(`3. paid from ${accountId} in ${settled.transaction} (${((performance.now() - t) / 1000).toFixed(1)} s)`);
console.log(`   → ${answer.output.replace(/\s+/g, ' ').trim().slice(0, 400)}`);

// 4. The receipt: for our payment (its channelId is the hash of the transaction id), for exactly what we paid,
//    signed by the operator's key in ENS.
const r = answer.receipt;
const digest = receiptDigest(296n, ESCROW, {
  channelId: exactReceiptId(settled.transaction),
  serviceNode: info.node,
  requestHash: textHash(JSON.stringify(request)),
  outputHash: textHash(answer.output),
  modelHash: r.modelHash as `0x${string}`,
  cumulativeAmount: BigInt(offer.amount),
});
if (JSON.stringify(answer.request) !== JSON.stringify(request)) throw new Error('the provider ran a different request');
if (r.digest !== digest) throw new Error('receipt is for another request, answer or amount');
if (!verifyReceipt(digest, Buffer.from(r.signature, 'base64'), info.operatorKey)) throw new Error(`receipt is not signed by ${info.operator}'s key`);
console.log(`4. receipt ${digest.slice(0, 18)}… signed by ${info.operator} ✓`);

// Keep the whole answer: it's the evidence a spot check needs (checkpoint 17), and only the buyer has it.
const dir = new URL('../../.keys/answers/', import.meta.url);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const evidence = {
  service: info.name,
  account: info.payee,
  request,
  output: answer.output,
  receipt: {
    channelId: exactReceiptId(settled.transaction).toString(),
    serviceNode: info.node,
    requestHash: textHash(JSON.stringify(request)),
    outputHash: textHash(answer.output),
    modelHash: r.modelHash,
    cumulativeAmount: offer.amount,
  },
  digest,
  signature: r.signature,
};
writeFileSync(new URL(`${digest}.json`, dir), JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
console.log(`   kept for spot checks: .keys/answers/${digest}.json`);
console.log(`   payment: https://hashscan.io/testnet/transaction/${settled.transaction}`);
if (info.hcsTopic) console.log(`   receipts: https://hashscan.io/testnet/topic/${info.hcsTopic}`);

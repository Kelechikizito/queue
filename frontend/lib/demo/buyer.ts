// The live demo's buyer: an outside agent paying a Queue service per call with Hedera's standard x402 `exact`
// scheme, from the app's demo wallet. The same four checks as agents/src/buyer/exact.ts, reported step by step:
//
//   1. look the service up by name in ENS: who gets paid, the price, the key that signs its receipts
//   2. ask without paying → 402; its `exact` offer must pay ENS's account, at ENS's price
//   3. sign the USDC transfer and ask again; the provider's facilitator settles it, the answer comes back
//   4. the receipt must be signed by the operator's key in ENS, for this request, this answer and this amount

import 'server-only';

import { x402Client, x402HTTPClient } from '@x402/core/client';
import { createClientHederaSigner, PrivateKey, type ClientHederaSigner } from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/client';
import type { PaymentRequired } from '@x402/core/types';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { accountIdOf, ESCROW, MIRROR, sepoliaClient, USDC_TOKEN_ID } from '../queue/chain';
import { lookupService, type ServiceInfo } from '../queue/ens';
import { holdFor, parsePrice, samePrice } from '../queue/price';
import { buildRequest } from '../queue/request';
import { exactReceiptId, receiptDigest, textHash, verifyReceipt } from '../queue/receipt';

const NETWORK = 'hedera:testnet';

export type Step =
  | { step: 'lookup'; name: string; price: string; payee: string; operator: string; endpoint: string; prefersUsdc: boolean | null; hcsTopic: string | null; model: string }
  | { step: 'offer'; amount: string; payTo: string; feePayer: string }
  | { step: 'paid'; payer: string; tx: string; seconds: number }
  | { step: 'answer'; output: string }
  | { step: 'receipt'; digest: Hex; signer: string; modelHash: string }
  | { step: 'error'; message: string };

export type ExactOffer = {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  extra: { feePayer: string; serviceNode: Hex; price: string };
};

/** Steps 1 and 2: the service as ENS describes it, and its 402, checked against ENS. Nothing is paid. */
export type Quote = {
  info: ServiceInfo;
  body: { messages: { role: 'user'; content: string }[]; max_tokens: number };
  required: PaymentRequired;
  offer: ExactOffer;
};

export const askBody = (question: string): Quote['body'] => ({ messages: [{ role: 'user', content: question }], max_tokens: 400 });

const post = (info: ServiceInfo, body: Quote['body'], headers: Record<string, string> = {}) =>
  fetch(info.endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(240_000),
  });

/** An HTTP client for reading 402s and encoding payments; the signer only matters when paying. */
const httpClient = (signer: ClientHederaSigner) => new x402HTTPClient(new x402Client().register(NETWORK, new ExactHederaScheme(signer)));

export async function lookup(service: string, emit: (s: Step) => void): Promise<ServiceInfo> {
  const info = await lookupService(service, sepoliaClient());
  emit({
    step: 'lookup',
    name: info.name,
    price: info.priceText,
    payee: info.payee,
    operator: info.operator,
    endpoint: info.endpoint,
    prefersUsdc: info.prefersUsdc,
    hcsTopic: info.hcsTopic,
    model: info.model,
  });
  return info;
}

/** Throws unless the 402's `exact` offer pays ENS's account, in USDC, for this service, at ENS's price. */
export async function checkOffer(info: ServiceInfo, body: Quote['body'], required: PaymentRequired): Promise<ExactOffer> {
  const offer = required.accepts.find((a) => a.scheme === 'exact' && a.network === NETWORK) as ExactOffer | undefined;
  if (!offer) throw new Error(`${info.name} doesn't take exact payments on Hedera testnet`);
  const payToEvm = ((await (await fetch(`${MIRROR}/api/v1/accounts/${offer.payTo}`)).json()) as { evm_address?: string }).evm_address;
  const { request, promptBytes } = buildRequest(info.model, body);
  const most = holdFor(promptBytes, request.options.num_predict, info.price);
  const wrong =
    payToEvm?.toLowerCase() !== info.payee.toLowerCase() ? `it pays ${offer.payTo} (${payToEvm}), ENS says ${info.payee}`
    : offer.asset !== USDC_TOKEN_ID ? `it asks for token ${offer.asset}, not USDC`
    : offer.extra.serviceNode !== info.node ? 'it names another service'
    : !samePrice(parsePrice(offer.extra.price), info.price) ? `its price is ${offer.extra.price}, ENS says ${info.priceText}`
    : BigInt(offer.amount) > most ? `it asks ${offer.amount} units, ENS's price allows at most ${most}`
    : null;
  if (wrong) throw new Error(`the 402 doesn't match ENS: ${wrong}. Nothing was paid.`);
  return offer;
}

export async function quote(service: string, question: string, emit: (s: Step) => void): Promise<Quote> {
  const info = await lookup(service, emit);
  const body = askBody(question);
  const first = await post(info, body).catch(() => {
    throw new Error(`${info.name}'s endpoint doesn't answer: its operator may be offline`);
  });
  if (first.status !== 402) throw new Error(`expected a 402 asking for payment, got ${first.status}`);
  const required = httpClient(NO_SIGNER).getPaymentRequiredResponse((h) => first.headers.get(h), await first.json());
  const offer = await checkOffer(info, body, required);
  emit({ step: 'offer', amount: offer.amount, payTo: offer.payTo, feePayer: offer.extra.feePayer });
  return { info, body, required, offer };
}

/** Steps 3 and 4: pay with `signer`, get the answer, and check its receipt against the operator's key in ENS. */
export async function payAndCheck(q: Quote, signer: ClientHederaSigner, emit: (s: Step) => void): Promise<void> {
  const { info, body, required, offer } = q;
  const http = httpClient(signer);
  const payload = await http.createPaymentPayload({ ...required, accepts: [offer as never] });
  const t = performance.now();
  const paid = await post(info, body, http.encodePaymentSignatureHeader(payload));
  const text = await paid.text();
  if (paid.status !== 200) throw new Error(`the provider answered ${paid.status}: ${text.slice(0, 200)}`);
  const settled = http.getPaymentSettleResponse((h) => paid.headers.get(h));
  const answer = JSON.parse(text) as { output: string; request: unknown; receipt: Record<string, string> };
  emit({ step: 'paid', payer: signer.accountId, tx: settled.transaction, seconds: Math.round((performance.now() - t) / 100) / 10 });
  emit({ step: 'answer', output: answer.output });

  const { request } = buildRequest(info.model, body);
  const r = answer.receipt;
  const digest = receiptDigest(296n, ESCROW, {
    channelId: exactReceiptId(settled.transaction),
    serviceNode: info.node,
    requestHash: textHash(JSON.stringify(request)),
    outputHash: textHash(answer.output),
    modelHash: r.modelHash as Hex,
    cumulativeAmount: BigInt(offer.amount),
  });
  if (JSON.stringify(answer.request) !== JSON.stringify(request)) throw new Error('the provider ran a different request than we sent');
  if (r.digest !== digest) throw new Error('the receipt is for another request, answer or amount');
  if (!verifyReceipt(digest, Buffer.from(r.signature, 'base64'), info.operatorKey)) {
    throw new Error(`the receipt is not signed by ${info.operator}'s key in ENS`);
  }
  emit({ step: 'receipt', digest, signer: info.operator, modelHash: r.modelHash });
}

/** The house-wallet run: all four steps, paid from the demo wallet's key. */
export async function runDemo(opts: { service: string; question: string; key: Hex; emit: (s: Step) => void }): Promise<void> {
  const q = await quote(opts.service, opts.question, opts.emit);
  const accountId = await accountIdOf(privateKeyToAccount(opts.key).address);
  const signer = createClientHederaSigner(accountId, PrivateKey.fromStringECDSA(opts.key.slice(2)), { network: NETWORK });
  await payAndCheck(q, signer, opts.emit);
}

/** Reading a 402 never signs anything. */
const NO_SIGNER: ClientHederaSigner = {
  accountId: '0.0.0',
  createPartiallySignedTransferTransaction: () => Promise.reject(new Error('not paying here')),
};

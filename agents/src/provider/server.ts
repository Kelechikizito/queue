// The provider server: one service, behind x402.
//
//   POST /x402  { messages: [{ role, content }], max_tokens? }
//     no payment          → 402 with what the call costs at most and where to pay (PAYMENT-REQUIRED), two ways:
//     queue-voucher       → the buyer's newest voucher. Checked here (no gas); if it covers what's spent plus this
//                           call's hold, the model runs, the call is charged what it used, and the answer comes
//                           back with a receipt signed by the operator's SLH-DSA key. The receipt goes to HCS.
//     exact               → a signed USDC transfer of the hold (exact.ts). The facilitator settles it first; then
//                           the model runs and the answer comes back with a receipt, as above, whose channelId is
//                           the hash of the paying transaction (exactReceiptId).
//
//   Started by main.ts:  cd agents && node src/provider/main.ts <agent> <service>     e.g.  alice llama-3b

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import type { Address, Hex } from 'viem';

import type { AgentKeys } from '../keys.ts';
import { Channels, CLOSE_MARGIN_SECONDS, creditOf, PaymentError, type Entry, type Service } from './channels.ts';
import { decodeExact, exactReceiptId, exactRequirements, takeExact, type ExactTerms } from './exact.ts';
import { buildRequest, type Answer, type Infer, type OllamaRequest } from './ollama.ts';
import { chargeFor, holdFor, type Price } from './price.ts';
import { receiptDigest, signReceipt, textHash, type Receipt } from './receipt.ts';
import {
  decodePayment,
  encodeHeader,
  EXACT,
  HEADER_REQUIRED,
  HEADER_RESPONSE,
  HEADER_SIGNATURE,
  NETWORK,
  SCHEME,
  schemeOf,
  X402_VERSION,
  type PaymentRequired,
  type PaymentResponse,
  type Requirements,
} from './x402.ts';

/** How an `exact` call was paid: the Hedera transaction and the buyer's account. */
export type Paid = { scheme: typeof EXACT; payer: string; transaction: string };

export type Provider = {
  /** `price` and `priceText` are read on every request, so a swarm can re-price itself while it runs. */
  service: Service & { usdc: Address; price: Price; priceText: string; model: string; modelHash: Hex; url: string };
  channels: Channels;
  keys: AgentKeys;
  infer: Infer;
  /** Hedera `exact` payments, if this provider takes them. */
  exact?: ExactTerms;
  /** Posts a receipt to HCS (in the background), with what the call was charged. `paid` is set for an `exact` call. */
  publish: (receipt: Receipt, digest: Hex, charged: bigint, paid?: Paid) => void;
  log?: (line: string) => void;
};

const MAX_BODY = 64 * 1024;
/** A voucher header is ~15 KB (the SLH-DSA signature alone is 7,856 bytes); Node's default limit is 16 KB. */
export const MAX_HEADER = 64 * 1024;

/**
 * How long an idle connection stays open. Node's default is 5 s, but a buyer often pauses longer between calls
 * (signing a voucher, or a swarm waiting on its own work), then reuses the socket just as the server closes it:
 * ECONNRESET. Longer than any such pause, and under the headers timeout as Node requires.
 */
export const KEEP_ALIVE_MS = 65_000;

export function createProvider(p: Provider): Server {
  const log = p.log ?? console.log;
  const server = createServer({ maxHeaderSize: MAX_HEADER, keepAliveTimeout: KEEP_ALIVE_MS, headersTimeout: KEEP_ALIVE_MS + 1_000 }, (req, res) => {
    handle(p, req, res, log).catch((err) => {
      log(`error: ${(err as Error).message.split('\n')[0]}`);
      if (!res.headersSent) json(res, 500, { error: 'internal error' });
    });
  });
  return server;
}

async function handle(p: Provider, req: IncomingMessage, res: ServerResponse, log: (line: string) => void): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (path !== new URL(p.service.url).pathname) return json(res, 404, { error: 'not found' });
  if (req.method !== 'POST') return json(res, 405, { error: 'POST a JSON body: { messages, max_tokens? }' });

  let built: ReturnType<typeof buildRequest>;
  try {
    built = buildRequest(p.service.model, JSON.parse(await readBody(req)));
  } catch (err) {
    return json(res, 400, { error: (err as Error).message });
  }
  const { request, promptBytes } = built;
  const hold = holdFor(promptBytes, request.options.num_predict, p.service.price);

  const header = req.headers[HEADER_SIGNATURE];
  if (typeof header !== 'string') return paymentRequired(p, res, hold, 'payment required');
  if (p.exact && schemeOf(header) === EXACT) return handleExact(p, p.exact, res, request, hold, header, log);

  let payment: ReturnType<typeof decodePayment>;
  try {
    payment = decodePayment(header);
  } catch (err) {
    return paymentRequired(p, res, hold, (err as Error).message);
  }
  const { channelId } = payment;

  try {
    await p.channels.with(channelId, async () => {
      const entry = await p.channels.accept(channelId, payment.cumulativeAmount, payment.signature);
      if (creditOf(entry) < hold) throw new PaymentError('insufficient_credit', entry);

      const answer = await p.infer(request);
      const charged = chargeFor(answer.promptTokens + answer.outputTokens, hold, p.service.price);
      p.channels.charge(entry, charged);

      const { receipt, digest, signature } = signed(p, channelId, request, answer.text, BigInt(entry.spent));
      log(`channel ${channelId}: ${answer.promptTokens}+${answer.outputTokens} tokens, charged ${charged}, spent ${entry.spent}, credit left ${creditOf(entry)}`);

      const response: PaymentResponse = {
        success: true,
        network: NETWORK,
        payer: entry.buyer,
        transaction: '',
        extra: { channelId: channelId.toString(), charged: charged.toString(), spent: entry.spent, credit: creditOf(entry).toString() },
      };
      res.setHeader(HEADER_RESPONSE, encodeHeader(response));
      json(res, 200, answerBody(answer, charged, request, receipt, digest, signature));
      p.publish(receipt, digest, charged);
    });
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    log(`channel ${channelId}: refused, ${err.reason}`);
    return paymentRequired(p, res, hold, err.reason, channelId, err.entry);
  }
}

/**
 * An `exact` call: settle first, then run. A Hedera transfer is only valid for 120 s after the buyer signs it, and
 * a swarm answer can take longer than that, so the money moves before the work. If the work then fails, the buyer
 * has paid for nothing: the error is logged with the transaction, for a manual refund.
 */
async function handleExact(
  p: Provider,
  terms: ExactTerms,
  res: ServerResponse,
  request: OllamaRequest,
  hold: bigint,
  header: string,
  log: (line: string) => void,
): Promise<void> {
  const wanted = exactRequirements(terms, p.service, hold);
  let paid: Paid;
  try {
    const payment = decodeExact(header);
    paid = { scheme: EXACT, ...(await takeExact(terms, payment, wanted)) };
  } catch (err) {
    const reason = err instanceof PaymentError ? err.reason : (err as Error).message;
    log(`exact: refused, ${reason}`);
    return paymentRequired(p, res, hold, reason);
  }
  log(`exact: ${paid.payer} paid ${hold} in ${paid.transaction}`);

  let answer: Answer;
  try {
    answer = await p.infer(request);
  } catch (err) {
    log(`exact: REFUND OWED to ${paid.payer}, ${hold} (paid in ${paid.transaction}): ${(err as Error).message.split('\n')[0]}`);
    throw err;
  }
  const { receipt, digest, signature } = signed(p, exactReceiptId(paid.transaction), request, answer.text, hold);
  const response: PaymentResponse = { success: true, network: NETWORK, payer: paid.payer, transaction: paid.transaction, extra: { charged: hold.toString() } };
  res.setHeader(HEADER_RESPONSE, encodeHeader(response));
  json(res, 200, answerBody(answer, hold, request, receipt, digest, signature));
  p.publish(receipt, digest, hold, paid);
}

/** The receipt for an answer, signed with the operator's key. An `exact` call's names its payment, for its price. */
function signed(p: Provider, channelId: bigint, request: OllamaRequest, output: string, cumulativeAmount: bigint) {
  const receipt: Receipt = {
    channelId,
    serviceNode: p.service.node,
    requestHash: textHash(JSON.stringify(request)),
    outputHash: textHash(output),
    modelHash: p.service.modelHash,
    cumulativeAmount,
  };
  const digest = receiptDigest(p.service.chainId, p.service.escrow, receipt);
  return { receipt, digest, signature: signReceipt(digest, p.keys.secretKey) };
}

function answerBody(
  answer: Answer,
  charged: bigint,
  request: OllamaRequest,
  receipt: Receipt,
  digest: Hex,
  signature: Uint8Array,
) {
  return {
    output: answer.text,
    usage: { promptTokens: answer.promptTokens, outputTokens: answer.outputTokens },
    charged: charged.toString(),
    request,
    receipt: { ...stringify(receipt), digest, signature: Buffer.from(signature).toString('base64') },
  };
}

export function requirements(p: Provider, hold: bigint, channelId?: bigint, entry?: Entry): Requirements {
  const s = p.service;
  return {
    scheme: SCHEME,
    network: NETWORK,
    amount: hold.toString(),
    asset: s.usdc,
    payTo: s.payee,
    maxTimeoutSeconds: 300,
    extra: {
      escrow: s.escrow,
      chainId: Number(s.chainId),
      service: s.name,
      serviceNode: s.node,
      price: s.priceText,
      closeMarginSeconds: CLOSE_MARGIN_SECONDS,
      ...(channelId !== undefined && entry
        ? { channel: { id: channelId.toString(), spent: entry.spent, credit: creditOf(entry).toString() } }
        : {}),
    },
  };
}

function paymentRequired(p: Provider, res: ServerResponse, hold: bigint, error: string, channelId?: bigint, entry?: Entry): void {
  const body: PaymentRequired = {
    x402Version: X402_VERSION,
    error,
    resource: { url: p.service.url, description: `${p.service.name}: ${p.service.model}`, mimeType: 'application/json' },
    accepts: [
      requirements(p, hold, channelId, entry),
      ...(p.exact ? [exactRequirements(p.exact, p.service, hold)] : []),
    ],
  };
  res.setHeader(HEADER_REQUIRED, encodeHeader(body));
  json(res, 402, body);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

const stringify = (r: Receipt) => ({ ...r, channelId: r.channelId.toString(), cumulativeAmount: r.cumulativeAmount.toString() });

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error(`body larger than ${MAX_BODY} bytes`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

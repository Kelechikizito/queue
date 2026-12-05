// The buyer's x402 client for `queue-voucher` services.
//
//   quote(body)       POST without paying → 402. Its terms must match what ENS says about the service: the payee,
//                     the namehash, the price; and Queue's escrow, chain and USDC. Nothing is paid to a provider
//                     whose 402 disagrees with its name.
//   call(id, body)    sign (or reuse) a voucher that covers this call, POST it, and check the answer and its receipt.

import type { Address } from 'viem';

import { buildRequest } from '../provider/ollama.ts';
import { holdFor, parsePrice, samePrice } from '../provider/price.ts';
import {
  decodeHeader,
  encodeHeader,
  HEADER_REQUIRED,
  HEADER_SIGNATURE,
  NETWORK,
  SCHEME,
  X402_VERSION,
  type PaymentRequired,
  type Requirements,
} from '../provider/x402.ts';

import type { ServiceInfo } from './lookup.ts';
import { acceptAnswer, ProviderError, voucherFor, type PaidAnswer, type TabBook, type VoucherSigner } from './tab.ts';

export type Body = { messages: { role: 'system' | 'user' | 'assistant'; content: string }[]; max_tokens?: number };

/** What the buyer knows without asking the provider. */
export type Network = { escrow: Address; chainId: bigint; usdc: Address };

export type CallResult = { output: string; charged: bigint; spent: bigint; tokens: number; receipt: PaidAnswer['receipt'] };

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function samePriceText(text: string, info: ServiceInfo): boolean {
  try {
    return samePrice(parsePrice(text), info.price);
  } catch {
    return false;
  }
}

export class BuyerClient {
  readonly info: ServiceInfo;
  private readonly net: Network;
  private readonly book: TabBook;
  private readonly signer: VoucherSigner;
  private readonly fetchFn: typeof fetch;

  constructor(info: ServiceInfo, net: Network, book: TabBook, signer: VoucherSigner, fetchFn: typeof fetch = fetch) {
    this.info = info;
    this.net = net;
    this.book = book;
    this.signer = signer;
    this.fetchFn = fetchFn;
  }

  /** The provider's terms for this body, checked against ENS. */
  async quote(body: Body): Promise<Requirements> {
    const res = await this.post(body);
    if (res.status !== 402) throw new ProviderError(`expected 402 for an unpaid call, got ${res.status}`);
    const req = this.terms(res, await res.text());
    const hold = this.holdOf(body).hold;
    if (BigInt(req.amount) > hold) throw new ProviderError(`402 holds ${req.amount}, the ENS price gives ${hold}`);
    return req;
  }

  /** One paid call on `channelId`. */
  async call(channelId: bigint, body: Body): Promise<CallResult> {
    const { request, hold } = this.holdOf(body);
    const voucher = await voucherFor(this.book, channelId, hold, this.signer);
    const payment = {
      x402Version: X402_VERSION,
      accepted: { scheme: SCHEME },
      payload: { channelId: channelId.toString(), cumulativeAmount: voucher.amount.toString(), signature: voucher.signature },
    };
    const res = await this.post(body, encodeHeader(payment));
    const text = await res.text();
    if (res.status === 402) {
      const req = this.terms(res, text);
      const error = (JSON.parse(text) as PaymentRequired).error;
      const theirs = req.extra.channel?.spent;
      const ours = this.book.tabs[channelId.toString()].spent;
      if (theirs !== undefined && theirs !== ours) {
        throw new ProviderError(`provider says ${theirs} spent, its receipts add up to ${ours}`);
      }
      throw new ProviderError(`payment refused: ${error}`);
    }
    if (res.status !== 200) throw new ProviderError(`provider answered ${res.status}: ${text.slice(0, 200)}`);

    const answer = JSON.parse(text) as PaidAnswer;
    const charged = acceptAnswer(this.book, channelId, request, hold, answer, this.info.operatorKey);
    const tokens = (answer.usage?.promptTokens ?? 0) + (answer.usage?.outputTokens ?? 0);
    return { output: answer.output, charged, spent: BigInt(this.book.tabs[channelId.toString()].spent), tokens, receipt: answer.receipt };
  }

  /** The request exactly as the provider must run it (the model from ENS), and the most it can cost. */
  private holdOf(body: Body) {
    const { request, promptBytes } = buildRequest(this.info.model, body);
    return { request, hold: holdFor(promptBytes, request.options.num_predict, this.info.price) };
  }

  /** The queue-voucher terms in a 402, after checking they match ENS and Queue's network. */
  private terms(res: Response, text: string): Requirements {
    const header = res.headers.get(HEADER_REQUIRED);
    const body = header ? decodeHeader<PaymentRequired>(header) : (JSON.parse(text) as PaymentRequired);
    const req = body.accepts?.find((a) => a.scheme === SCHEME);
    if (!req) throw new ProviderError(`the provider doesn't take ${SCHEME}`);
    const i = this.info;
    const wrong =
      req.network !== NETWORK ? 'network'
      : !eq(req.payTo, i.payee) ? `payTo (${req.payTo}, ENS says ${i.payee})`
      : !eq(req.extra.serviceNode, i.node) ? 'serviceNode'
      : !eq(req.extra.escrow, this.net.escrow) ? `escrow (${req.extra.escrow})`
      : BigInt(req.extra.chainId) !== this.net.chainId ? 'chainId'
      : !eq(req.asset, this.net.usdc) ? 'asset'
      : !samePriceText(req.extra.price, i) ? `price (${req.extra.price}, ENS says ${i.priceText})`
      : null;
    if (wrong) throw new ProviderError(`402 doesn't match ${i.name} in ENS: ${wrong}`);
    return req;
  }

  private post(body: Body, payment?: string): Promise<Response> {
    return this.fetchFn(this.info.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(payment ? { [HEADER_SIGNATURE]: payment } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(300_000),
    });
  }
}

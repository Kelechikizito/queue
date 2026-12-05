// The x402 messages (x402 v2: PAYMENT-REQUIRED, PAYMENT-SIGNATURE and PAYMENT-RESPONSE headers, each base64 JSON).
// A 402 offers two ways to pay:
//
//   queue-voucher  Queue's own scheme. `amount` is the most the call can cost, held before it runs; the payment is
//                  the buyer's newest voucher on a ChannelEscrow channel. It may cover more than this call: the
//                  provider keeps serving until the calls add up to the voucher. Settles later, in one close.
//   exact          Hedera's standard x402 scheme (@x402/hedera), for any x402 client: the buyer signs a USDC
//                  transfer of exactly `amount` to the service's account, and a facilitator pays its fee and
//                  submits it. One transaction per call, no channel. Built in exact.ts.

import type { Address, Hex } from 'viem';

export const X402_VERSION = 2;
export const SCHEME = 'queue-voucher';
export const EXACT = 'exact';
export const NETWORK = 'hedera:testnet';

export const HEADER_REQUIRED = 'payment-required';
export const HEADER_SIGNATURE = 'payment-signature';
export const HEADER_RESPONSE = 'payment-response';

export type Requirements = {
  scheme: typeof SCHEME;
  network: typeof NETWORK;
  /** USDC units (6 decimals): the most this call can cost. */
  amount: string;
  asset: Address;
  /** The service's AgentAccount, as QueueDirectory lists it: the channel's payee. */
  payTo: Address;
  maxTimeoutSeconds: number;
  extra: {
    escrow: Address;
    chainId: number;
    service: string;
    serviceNode: Hex;
    /** The price as the service's ENS `queue.price` says it, e.g. "0.002 USDC / 1k tokens". */
    price: string;
    /** A channel must stay open at least this long after a call, so the provider has time to close it. */
    closeMarginSeconds: number;
    /** Present when the request named a channel: what it has spent and what the newest voucher allows. */
    channel?: { id: string; spent: string; credit: string };
  };
};

/** Hedera `exact` terms, as @x402/hedera reads them. Ids are Hedera's `0.0.x`, not EVM addresses. */
export type ExactRequirements = {
  scheme: typeof EXACT;
  network: typeof NETWORK;
  /** USDC units (6 decimals): what this call costs, paid up front. */
  amount: string;
  /** USDC's token id, 0.0.429274. */
  asset: string;
  /** The service's AgentAccount, as a Hedera account id. Its EVM address is the one ENS and QueueDirectory list. */
  payTo: string;
  maxTimeoutSeconds: number;
  extra: {
    /** The facilitator's account: it pays the transaction fee. */
    feePayer: string;
    service: string;
    serviceNode: Hex;
    price: string;
  };
};

export type PaymentRequired = {
  x402Version: number;
  error?: string;
  resource: { url: string; description: string; mimeType: string };
  accepts: (Requirements | ExactRequirements)[];
};

/** The voucher: the buyer's signature over voucherDigest(channelId, serviceNode, cumulativeAmount). */
export type VoucherPayload = { channelId: string; cumulativeAmount: string; signature: string /* base64 */ };

export type PaymentPayload = { x402Version: number; accepted: Requirements; payload: VoucherPayload };

export type VoucherResponse = {
  success: boolean;
  network: typeof NETWORK;
  payer: Address;
  /** Vouchers settle later, in one ChannelEscrow.close; there is no transaction per call. */
  transaction: '';
  extra: { channelId: string; charged: string; spent: string; credit: string };
};

export type ExactResponse = {
  success: boolean;
  network: typeof NETWORK;
  /** The buyer's Hedera account id. */
  payer: string;
  /** The Hedera transaction that paid, e.g. 0.0.123@1764900000.000000000. */
  transaction: string;
  extra: { charged: string };
};

export type PaymentResponse = VoucherResponse | ExactResponse;

/** The scheme a PAYMENT-SIGNATURE header names, without checking the rest. */
export function schemeOf(header: string): string | undefined {
  try {
    return decodeHeader<{ accepted?: { scheme?: string } }>(header)?.accepted?.scheme;
  } catch {
    return undefined;
  }
}

export const encodeHeader = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64');

export function decodeHeader<T>(value: string): T {
  return JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as T;
}

/** Reads a PAYMENT-SIGNATURE header. Throws a short reason on anything malformed. */
export function decodePayment(header: string): { channelId: bigint; cumulativeAmount: bigint; signature: Uint8Array } {
  let p: PaymentPayload;
  try {
    p = decodeHeader<PaymentPayload>(header);
  } catch {
    throw new Error('payment header is not base64 JSON');
  }
  if (p?.x402Version !== X402_VERSION) throw new Error(`x402Version must be ${X402_VERSION}`);
  if (p.accepted?.scheme !== SCHEME) throw new Error(`scheme must be ${SCHEME}`);
  const v = p.payload;
  if (!/^\d{1,30}$/.test(v?.channelId ?? '') || !/^\d{1,30}$/.test(v?.cumulativeAmount ?? '')) {
    throw new Error('channelId and cumulativeAmount must be whole numbers');
  }
  if (typeof v.signature !== 'string' || v.signature.length > 16_384) throw new Error('bad signature');
  return { channelId: BigInt(v.channelId), cumulativeAmount: BigInt(v.cumulativeAmount), signature: Buffer.from(v.signature, 'base64') };
}

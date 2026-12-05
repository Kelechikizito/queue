// The x402 messages for the `queue-voucher` scheme (x402 v2: PAYMENT-REQUIRED, PAYMENT-SIGNATURE and
// PAYMENT-RESPONSE headers, each base64 JSON). Hedera's own `exact` scheme joins the 402 at checkpoint 14.
//
// A 402 says what the call will cost at most (`amount`, held before it runs) and where to pay: the escrow, the
// service's namehash and the account QueueDirectory lists. The payment is the buyer's newest voucher. It may
// cover more than this call: the provider keeps serving until the calls add up to the voucher.

import type { Address, Hex } from 'viem';

export const X402_VERSION = 2;
export const SCHEME = 'queue-voucher';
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

export type PaymentRequired = {
  x402Version: number;
  error?: string;
  resource: { url: string; description: string; mimeType: string };
  accepts: Requirements[];
};

/** The voucher: the buyer's signature over voucherDigest(channelId, serviceNode, cumulativeAmount). */
export type VoucherPayload = { channelId: string; cumulativeAmount: string; signature: string /* base64 */ };

export type PaymentPayload = { x402Version: number; accepted: Requirements; payload: VoucherPayload };

export type PaymentResponse = {
  success: boolean;
  network: typeof NETWORK;
  payer: Address;
  /** Vouchers settle later, in one ChannelEscrow.close; there is no transaction per call. */
  transaction: '';
  extra: { channelId: string; charged: string; spent: string; credit: string };
};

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

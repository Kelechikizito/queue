// Hedera's `exact` x402 scheme on the provider: how an outside agent with any x402 client pays per call, with no
// channel and nothing Queue-specific. The buyer signs a USDC transfer of exactly the call's price to the service's
// account; the provider hands it to a facilitator, which checks it (verify), pays the fee and submits it (settle).
// Only then does the model run. The facilitator is ours (src/facilitator/main.ts) but any Hedera facilitator works:
// the provider never holds its key, and the facilitator never holds the buyer's money.
//
// Per-token services take `exact` too, charging the call's hold: the most it could cost, since `exact` has no
// refund. The voucher channel stays the cheaper way to buy a model; `exact` is the easy way.

import { keccak256, toBytes, type Hex } from 'viem';

import { PaymentError } from './channels.ts';
import { decodeHeader, EXACT, NETWORK, X402_VERSION, type ExactRequirements } from './x402.ts';

/** USDC on Hedera testnet, as a token id (its EVM address is 0x…068cDa). */
export const USDC_TOKEN_ID = '0.0.429274';

/**
 * An `exact` call has no channel, so its receipt's `channelId` names the payment instead: the keccak256 of the Hedera
 * transaction id. Two payments for the same question then get two different receipts, and anyone holding a receipt
 * can find the transfer it answers. Real channel ids are small counters, so the two never meet.
 */
export const exactReceiptId = (transaction: string): bigint => BigInt(keccak256(toBytes(transaction)));

/** Settling waits for consensus, so a buyer's transaction must still be valid then (Hedera allows 120 s). */
export const EXACT_TIMEOUT_SECONDS = 120;

/** The x402 payment payload, as @x402/core sends it. */
export type ExactPayment = { x402Version: number; accepted: ExactRequirements; payload: Record<string, unknown>; resource?: unknown };

/** The two calls a facilitator answers. @x402/core's HTTPFacilitatorClient has this shape; tests fake it. */
export interface Facilitator {
  verify(payment: ExactPayment, requirements: ExactRequirements): Promise<{ isValid: boolean; invalidReason?: string; payer?: string }>;
  settle(
    payment: ExactPayment,
    requirements: ExactRequirements,
  ): Promise<{ success: boolean; errorReason?: string; payer?: string; transaction: string }>;
}

/** Where `exact` payments go: the service's account id, the facilitator, and the account it pays fees from. */
export type ExactTerms = { facilitator: Facilitator; payTo: string; feePayer: string };

export function exactRequirements(
  terms: ExactTerms,
  service: { name: string; node: Hex; priceText: string },
  amount: bigint,
): ExactRequirements {
  return {
    scheme: EXACT,
    network: NETWORK,
    amount: amount.toString(),
    asset: USDC_TOKEN_ID,
    payTo: terms.payTo,
    maxTimeoutSeconds: EXACT_TIMEOUT_SECONDS,
    extra: { feePayer: terms.feePayer, service: service.name, serviceNode: service.node, price: service.priceText },
  };
}

/** Reads an `exact` PAYMENT-SIGNATURE header. Throws a short reason on anything malformed. */
export function decodeExact(header: string): ExactPayment {
  let p: ExactPayment;
  try {
    p = decodeHeader<ExactPayment>(header);
  } catch {
    throw new Error('payment header is not base64 JSON');
  }
  if (p?.x402Version !== X402_VERSION) throw new Error(`x402Version must be ${X402_VERSION}`);
  if (p.accepted?.scheme !== EXACT || p.accepted.network !== NETWORK) throw new Error(`scheme must be ${EXACT} on ${NETWORK}`);
  if (typeof p.payload !== 'object' || p.payload === null) throw new Error('no payload');
  return p;
}

/**
 * Takes the payment: the buyer must have accepted exactly these terms (this call's price, to this service), the
 * facilitator must find the transfer valid, then settle it on Hedera. Returns the payer and the transaction.
 * The requirements are rebuilt from the request, never read from the buyer, so a buyer can't name its own price.
 */
export async function takeExact(
  terms: ExactTerms,
  payment: ExactPayment,
  requirements: ExactRequirements,
): Promise<{ payer: string; transaction: string }> {
  const a = payment.accepted;
  if (a.amount !== requirements.amount || a.asset !== requirements.asset || a.payTo !== requirements.payTo) {
    throw new PaymentError('terms_changed');
  }
  if (a.extra?.feePayer !== requirements.extra.feePayer) throw new PaymentError('fee_payer_changed');

  const checked = await terms.facilitator.verify(payment, requirements);
  if (!checked.isValid) throw new PaymentError(checked.invalidReason ?? 'invalid_payment');
  const settled = await terms.facilitator.settle(payment, requirements);
  if (!settled.success) throw new PaymentError(settled.errorReason ?? 'settlement_failed');
  return { payer: settled.payer ?? checked.payer ?? '', transaction: settled.transaction };
}

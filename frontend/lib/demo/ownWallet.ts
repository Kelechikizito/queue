// Paying the demo from the visitor's own Hedera wallet (HashPack, through WalletConnect). The payment is the same
// x402 `exact` transfer the demo wallet makes, built the way @x402/hedera's createClientHederaSigner builds it:
// USDC from the visitor to the provider, with the facilitator as the transaction's payer (it pays the fee). Only
// the signature comes from somewhere else:
//
//   1. prepare: the server builds the transfer for the visitor's account, frozen for one node, and hands the
//      browser its body bytes (HIP-820's `transactionBody`)
//   2. the wallet signs those bytes (`hedera_signTransaction`) and returns a signature map
//   3. pay: the server checks the transfer is still the one the 402 asked for and the signature is the account's
//      own key over those bytes, adds it, and pays with it like any x402 client
//
// The visitor's key never leaves their wallet; the server only ever holds a signature for one 0.01 USDC transfer.

import 'server-only';

import { PublicKey } from '@hiero-ledger/sdk';
import type { ClientHederaSigner } from '@x402/hedera';

import { MIRROR, USDC_TOKEN_ID } from '../queue/chain';
import type { ExactOffer } from './buyer';
import { signedTransfer } from './transfer';

export { buildTransfer } from './transfer';

export const isAccountId = (s: unknown): s is string => typeof s === 'string' && /^0\.0\.\d{1,12}$/.test(s);

/** The visitor's account key, from the mirror node. Only single keys: HashPack accounts have one. */
async function accountKey(accountId: string): Promise<PublicKey> {
  const res = await fetch(`${MIRROR}/api/v1/accounts/${accountId}`);
  if (!res.ok) throw new Error(`couldn't find account ${accountId} on Hedera testnet`);
  const j = (await res.json()) as { key?: { _type: string; key: string } };
  if (j.key?._type === 'ECDSA_SECP256K1') return PublicKey.fromStringECDSA(j.key.key);
  if (j.key?._type === 'ED25519') return PublicKey.fromStringED25519(j.key.key);
  throw new Error(`account ${accountId} has a ${j.key?._type ?? 'missing'} key; this demo signs only with a single key`);
}

/** The visitor's USDC, or why they can't pay `amount`. */
export async function cannotPay(accountId: string, amount: bigint): Promise<string | null> {
  const res = await fetch(`${MIRROR}/api/v1/accounts/${accountId}/tokens?token.id=${USDC_TOKEN_ID}`);
  if (!res.ok) return `couldn't read account ${accountId} on Hedera testnet`;
  const j = (await res.json()) as { tokens: { balance: number }[] };
  if (j.tokens.length === 0) return `account ${accountId} hasn't linked testnet USDC (${USDC_TOKEN_ID}). Associate it in HashPack, then get some from faucet.circle.com.`;
  if (BigInt(j.tokens[0].balance) < amount) return `account ${accountId} holds ${j.tokens[0].balance / 1e6} USDC; this question costs ${Number(amount) / 1e6}. Top up at faucet.circle.com.`;
  return null;
}

/** A signer for `payAndCheck` that pays with the transfer the wallet signed, once it checks out (see signedTransfer). */
export async function walletSigner(payer: string, offer: ExactOffer, transaction: string, signatureMap: string): Promise<ClientHederaSigner> {
  const signed = signedTransfer(payer, offer, transaction, signatureMap, await accountKey(payer));
  return { accountId: payer, createPartiallySignedTransferTransaction: async () => signed };
}

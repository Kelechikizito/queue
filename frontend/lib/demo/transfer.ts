// The x402 `exact` transfer for a visitor's own wallet, without the network: build it unsigned, then check it and
// add the wallet's signature. Built the way @x402/hedera's createClientHederaSigner builds it: the offer's USDC from
// the payer to the provider, with the facilitator as the transaction's payer (it pays the fee). Frozen for one node,
// because a wallet signs one body (HIP-820's `transactionBody`).   Tested in scripts/transfer.test.mts.

import { proto } from '@hiero-ledger/proto';
import { AccountId, Client, PublicKey, TokenId, TransactionId, TransferTransaction } from '@hiero-ledger/sdk';

/** The parts of an x402 `exact` offer the transfer needs. */
export type TransferOffer = { amount: string; asset: string; payTo: string; extra: { feePayer: string } };

const NODE = AccountId.fromString('0.0.3');

/** The offer's transfer from `payer`, unsigned: base64 transaction bytes, and the base64 body bytes to sign. */
export function buildTransfer(payer: string, offer: TransferOffer): { transaction: string; body: string } {
  const token = TokenId.fromString(offer.asset);
  const amount = BigInt(offer.amount);
  const tx = new TransferTransaction()
    .addTokenTransfer(token, AccountId.fromString(payer), -amount)
    .addTokenTransfer(token, AccountId.fromString(offer.payTo), amount)
    .setTransactionId(TransactionId.generate(AccountId.fromString(offer.extra.feePayer)))
    .setNodeAccountIds([NODE]);
  const client = Client.forTestnet();
  try {
    tx.freezeWith(client);
  } finally {
    client.close();
  }
  const bytes = tx.toBytes();
  return { transaction: b64(bytes), body: b64(bodyOf(bytes)) };
}

/**
 * The transfer with the wallet's signature added, base64. Throws unless it is exactly the offer's transfer (this
 * payer, this payee, this amount of this token, the facilitator paying the fee, one node) and one signature in
 * `signatureMap` is `key`'s over its body.
 */
export function signedTransfer(payer: string, offer: TransferOffer, transaction: string, signatureMap: string, key: PublicKey): string {
  const bytes = Buffer.from(transaction, 'base64');
  const tx = TransferTransaction.fromBytes(bytes);
  if (!(tx instanceof TransferTransaction)) throw new Error('that is not a transfer. Nothing was paid.');
  const moves = tx.tokenTransfers.get(TokenId.fromString(offer.asset));
  const want = new Map([
    [payer, -BigInt(offer.amount)],
    [offer.payTo, BigInt(offer.amount)],
  ]);
  const ok =
    tx.tokenTransfers.size === 1 &&
    tx.hbarTransfers.size === 0 &&
    moves?.size === 2 &&
    [...want].every(([acct, amt]) => {
      const moved = moves.get(AccountId.fromString(acct));
      return moved != null && BigInt(moved.toString()) === amt;
    }) &&
    tx.transactionId?.accountId?.toString() === offer.extra.feePayer &&
    tx.nodeAccountIds?.length === 1;
  if (!ok) throw new Error('the signed transfer is not the one the 402 asked for. Nothing was paid.');

  const body = bodyOf(bytes);
  const sigs = proto.SignatureMap.decode(Buffer.from(signatureMap, 'base64')).sigPair ?? [];
  const sig = sigs.map((p) => p.ECDSASecp256k1 ?? p.ed25519).find((s): s is Uint8Array => !!s && key.verify(body, s));
  if (!sig) throw new Error(`the wallet's signature isn't from account ${payer}'s key. Nothing was paid.`);
  tx.addSignature(key, sig);
  return b64(tx.toBytes());
}

/** The body bytes of a one-node frozen transaction: what the payer's key signs. */
export function bodyOf(transactionBytes: Uint8Array): Uint8Array {
  const list = proto.TransactionList.decode(transactionBytes).transactionList;
  if (list.length !== 1 || !list[0].signedTransactionBytes) throw new Error('expected a transfer frozen for one node');
  const body = proto.SignedTransaction.decode(list[0].signedTransactionBytes).bodyBytes;
  if (!body) throw new Error('the transfer has no body');
  return body;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

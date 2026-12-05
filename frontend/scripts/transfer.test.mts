// The own-wallet payment, without a wallet: a software key stands in for HashPack and signs only the body bytes,
// as `hedera_signTransaction` does. The server must accept exactly that, and nothing else.   cd frontend && pnpm test

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { proto } from '@hiero-ledger/proto';
import { PrivateKey, Transaction, TransferTransaction } from '@hiero-ledger/sdk';

import { bodyOf, buildTransfer, signedTransfer, type TransferOffer } from '../lib/demo/transfer.ts';

const payer = '0.0.5005';
const offer: TransferOffer = { amount: '10000', asset: '0.0.429274', payTo: '0.0.11741671', extra: { feePayer: '0.0.7001' } };
const key = PrivateKey.fromStringECDSA('11'.repeat(32));

/** What HashPack hands back for a HIP-820 body: a SignatureMap with its signature over those bytes. */
function walletSigns(bodyB64: string, k = key): string {
  const sig = k.sign(Buffer.from(bodyB64, 'base64'));
  const map = proto.SignatureMap.create({ sigPair: [{ pubKeyPrefix: k.publicKey.toBytesRaw(), ECDSASecp256k1: sig }] });
  return Buffer.from(proto.SignatureMap.encode(map).finish()).toString('base64');
}

test('the transfer is the offer: USDC payer → payee, the facilitator pays the fee, one node', () => {
  const { transaction } = buildTransfer(payer, offer);
  const tx = Transaction.fromBytes(Buffer.from(transaction, 'base64')) as TransferTransaction;
  assert.ok(tx instanceof TransferTransaction);
  const moves = tx.tokenTransfers.get(offer.asset)!;
  assert.equal(moves.get(payer)!.toString(), '-10000');
  assert.equal(moves.get(offer.payTo)!.toString(), '10000');
  assert.equal(tx.transactionId!.accountId!.toString(), offer.extra.feePayer);
  assert.equal(tx.nodeAccountIds!.length, 1);
});

test("a wallet's body signature is accepted and lands in the transaction", () => {
  const { transaction, body } = buildTransfer(payer, offer);
  const out = Buffer.from(signedTransfer(payer, offer, transaction, walletSigns(body), key.publicKey), 'base64');
  const signed = proto.SignedTransaction.decode(proto.TransactionList.decode(out).transactionList[0].signedTransactionBytes!);
  assert.deepEqual(Buffer.from(signed.bodyBytes!), Buffer.from(bodyOf(Buffer.from(transaction, 'base64'))));
  const pair = signed.sigMap!.sigPair!.find((p) => p.ECDSASecp256k1);
  assert.ok(pair && key.publicKey.verify(signed.bodyBytes!, pair.ECDSASecp256k1!));
});

test("another key's signature is refused", () => {
  const { transaction, body } = buildTransfer(payer, offer);
  const other = PrivateKey.fromStringECDSA('22'.repeat(32));
  assert.throws(() => signedTransfer(payer, offer, transaction, walletSigns(body, other), key.publicKey), /isn't from account/);
});

test('a transfer that differs from the offer is refused, even if properly signed', () => {
  for (const changed of [
    { ...offer, amount: '20000' },
    { ...offer, payTo: '0.0.6666' },
    { ...offer, extra: { feePayer: '0.0.6666' } },
  ]) {
    const { transaction, body } = buildTransfer(payer, changed);
    assert.throws(() => signedTransfer(payer, offer, transaction, walletSigns(body), key.publicKey), /not the one the 402 asked for/);
  }
});

test('a signature over a different transfer is refused', () => {
  const a = buildTransfer(payer, offer);
  const b = buildTransfer(payer, offer); // a new transaction id, so a different body
  assert.throws(() => signedTransfer(payer, offer, a.transaction, walletSigns(b.body), key.publicKey), /isn't from account/);
});

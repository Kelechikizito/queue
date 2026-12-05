// The receipt log: one HCS (Hedera Consensus Service) topic per service. HCS gives each message an order and a
// timestamp anyone can read from the mirror node, so a provider can't later deny or reorder what it answered.
//
// The relayer's key pays the fees and is the topic's submit key, so only Queue's runtime can post to it. A message
// is the receipt without its 7,856-byte signature (HCS messages stop at 1,024 bytes); the buyer keeps the signed
// copy, and the digest here ties the two together.

import { AccountId, Client, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction } from '@hiero-ledger/sdk';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import type { Receipt } from './receipt.ts';

export const MIRROR = 'https://testnet.mirrornode.hedera.com';

/** The Hedera account id (0.0.x) behind an EVM address, from the mirror node. */
export async function accountIdOf(address: Address): Promise<string> {
  const res = await fetch(`${MIRROR}/api/v1/accounts/${address}`);
  if (!res.ok) throw new Error(`no Hedera account for ${address}`);
  return ((await res.json()) as { account: string }).account;
}

/** An SDK client paying with an ECDSA key that already has a Hedera account (e.g. the relayer). */
export async function hcsClient(privateKey: Hex): Promise<{ client: Client; key: PrivateKey }> {
  const key = PrivateKey.fromStringECDSA(privateKey.slice(2));
  const id = await accountIdOf(privateKeyToAccount(privateKey).address);
  return { client: Client.forTestnet().setOperator(AccountId.fromString(id), key), key };
}

export async function createTopic(client: Client, submitKey: PrivateKey, memo: string): Promise<string> {
  const tx = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(submitKey.publicKey).execute(client);
  const receipt = await tx.getReceipt(client);
  return receipt.topicId!.toString();
}

/** How an `exact` call was paid (server.ts's Paid). */
export type PaidBy = { scheme: 'exact'; payer: string; transaction: string };

/** One line of JSON per receipt. An `exact` call also names the transaction that paid it. */
export function receiptMessage(service: string, receipt: Receipt, digest: Hex, paid?: PaidBy): string {
  return JSON.stringify({
    v: 1,
    service,
    channelId: receipt.channelId.toString(),
    cumulativeAmount: receipt.cumulativeAmount.toString(),
    requestHash: receipt.requestHash,
    outputHash: receipt.outputHash,
    modelHash: receipt.modelHash,
    receipt: digest,
    ...(paid ? { paid: { scheme: paid.scheme, payer: paid.payer, tx: paid.transaction } } : {}),
  });
}

/** Posts one message; returns its transaction id. */
export async function post(client: Client, topicId: string, message: string): Promise<string> {
  const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(message).execute(client);
  await tx.getReceipt(client);
  return tx.transactionId.toString();
}

/** Posts in the background, one at a time, in order. A failure is logged; the answer was already sent. */
export function postQueue(send: (message: string) => Promise<string>, log: (line: string) => void) {
  let tail: Promise<void> = Promise.resolve();
  return (message: string): Promise<void> => {
    tail = tail.then(
      () => send(message).then((id) => log(`  HCS ${id}`)),
    ).catch((err) => log(`  HCS post failed: ${(err as Error).message.split('\n')[0]}`));
    return tail;
  };
}

// The key vault on Hedera: post a locked kit to the vault topic (paid by the guardian-relay wallet, the topic's only
// submitter) and read a name's locked kits back from the mirror node. The bytes are locked in the browser before
// they reach this file; nothing here can unlock them.

import 'server-only';

import { AccountId, Client, PrivateKey, TopicMessageSubmitTransaction } from '@hiero-ledger/sdk';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { accountIdOf, MIRROR, VAULT_TOPIC } from '../queue/chain';
import { recordsFromMessages, type MirrorMessage, type VaultEntry } from './mirror';

/** Posts one locked kit; returns its sequence number on the topic. Over 1 KB, the SDK splits it into chunks. */
export async function postLocked(relayKey: Hex, bytes: Uint8Array): Promise<number> {
  const key = PrivateKey.fromStringECDSA(relayKey.slice(2));
  const id = await accountIdOf(privateKeyToAccount(relayKey).address);
  const client = Client.forTestnet().setOperator(AccountId.fromString(id), key);
  try {
    const tx = new TopicMessageSubmitTransaction().setTopicId(VAULT_TOPIC).setMessage(bytes).setMaxChunks(4);
    const [first] = await tx.executeAll(client);
    const receipt = await first.getReceipt(client);
    return Number(receipt.topicSequenceNumber);
  } finally {
    client.close();
  }
}

/** The topic's messages, oldest first, up to `maxPages` pages of 100. */
async function topicMessages(maxPages = 30): Promise<MirrorMessage[]> {
  const out: MirrorMessage[] = [];
  let next: string | null = `/api/v1/topics/${VAULT_TOPIC}/messages?limit=100&order=asc`;
  for (let page = 0; next && page < maxPages; page++) {
    const res = await fetch(`${MIRROR}${next}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`mirror node: ${res.status}`);
    const j = (await res.json()) as { messages: MirrorMessage[]; links?: { next?: string | null } };
    out.push(...j.messages);
    next = j.links?.next ?? null;
  }
  return out;
}

/** Every locked kit saved under `label`, oldest first. The mirror node can lag a few seconds behind a new post. */
export async function lockedKitsFor(label: string): Promise<VaultEntry[]> {
  return recordsFromMessages(await topicMessages()).filter((r) => r.label === label);
}

// The buyer's side of a channel (its "tab" with one service): the deposit, the newest voucher it signed, and what
// the provider's receipts prove it has spent. Kept in agents/.keys/buyer-<agent>.json.
//
// What the buyer has at risk on a channel is its newest voucher, not what it spent: the provider closes with that
// voucher. So the buyer signs only enough for the next call:
//     voucher = spent so far + this call's hold
// and the provider charges what the call really used, never more than the hold. At most one hold minus one charge
// is promised and not used; each signature costs the buyer ~1.7 s.
//
// Every answer must come with a receipt signed by the operator's key from ENS, for exactly the request sent and
// the answer received, at a running total that adds up. Anything else and the buyer stops paying.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { hexToBytes, type Address, type Hex, type LocalAccount } from 'viem';

import { CTX_ERC1271 } from '../account/message.ts';
import { voucherDigest } from '../channel/voucher.ts';
import { sign } from '../pq/slhDsa.ts';
import type { OllamaRequest } from '../provider/ollama.ts';
import { receiptDigest, textHash, verifyReceipt, type Receipt } from '../provider/receipt.ts';

export type StoredReceipt = {
  channelId: string;
  serviceNode: Hex;
  requestHash: Hex;
  outputHash: Hex;
  modelHash: Hex;
  cumulativeAmount: string;
  digest: Hex;
  signature: string; // base64
};

export type Tab = {
  service: string;
  serviceNode: Hex;
  payee: Address;
  escrow: Address;
  chainId: string;
  deposit: string;
  expiresAt: number;
  /** The open transaction. */
  opened: string;
  /** The newest voucher signed: the most the provider can claim. */
  voucher?: { amount: string; signature: string /* base64 */ };
  /** What the receipts prove was spent. */
  spent: string;
  receipts: StoredReceipt[];
  /** Set once the channel is settled or timed out. */
  closed?: string;
};

/** The provider's answer to a paid call, as server.ts sends it. */
export type PaidAnswer = {
  output: string;
  charged: string;
  usage?: { promptTokens: number; outputTokens: number };
  request: OllamaRequest;
  receipt: StoredReceipt;
};

/** Signs a voucher digest for the buyer. */
export type VoucherSigner = (digest: Hex) => Promise<Uint8Array>;

/** An AgentAccount buyer: SLH-DSA under CTX_ERC1271; the escrow asks the account through ERC-1271. */
export const pqSigner = (secretKey: Uint8Array): VoucherSigner => async (digest) => sign(hexToBytes(digest), secretKey, CTX_ERC1271);

/** A plain wallet buyer (an outside agent): ECDSA over the digest, as EIP-712 signs it. */
export const walletSigner = (account: LocalAccount): VoucherSigner => async (digest) => hexToBytes(await account.sign!({ hash: digest }));

/** A reason to stop paying this provider. */
export class ProviderError extends Error {}

export class TabBook {
  readonly tabs: Record<string, Tab>;
  private readonly file: string | null;
  constructor(file: string | null) {
    this.file = file;
    this.tabs = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).tabs : {};
  }

  static at(url: URL): TabBook {
    return new TabBook(fileURLToPath(url));
  }

  /** The newest tab with this service that is still open and has `margin` seconds left; null if none. */
  current(service: string, now: number, margin: number): [bigint, Tab] | null {
    const ids = Object.keys(this.tabs).filter((id) => {
      const t = this.tabs[id];
      return t.service === service && t.expiresAt - margin > now && !t.closed;
    });
    const id = ids.sort((a, b) => Number(BigInt(b) - BigInt(a)))[0];
    return id ? [BigInt(id), this.tabs[id]] : null;
  }

  /** Write to a temporary file, then rename: a crash never leaves half a file. */
  save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ tabs: this.tabs }, null, 2) + '\n', { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }
}

/**
 * The voucher for a call that may cost up to `hold`: the newest one if it still covers it, else a new one for
 * spent + hold, signed by the buyer (SLH-DSA for an AgentAccount, ECDSA for a plain wallet). Saved before it
 * is sent: it is a promise to pay.
 */
export async function voucherFor(book: TabBook, channelId: bigint, hold: bigint, signer: VoucherSigner): Promise<{ amount: bigint; signature: string }> {
  const tab = book.tabs[channelId.toString()];
  const need = BigInt(tab.spent) + hold;
  if (need > BigInt(tab.deposit)) throw new ProviderError(`channel ${channelId} can't cover this call: open a new one`);
  if (tab.voucher && BigInt(tab.voucher.amount) >= need) return { amount: BigInt(tab.voucher.amount), signature: tab.voucher.signature };

  const digest = voucherDigest(BigInt(tab.chainId), tab.escrow, { channelId, serviceNode: tab.serviceNode, cumulativeAmount: need });
  const signature = Buffer.from(await signer(digest)).toString('base64');
  tab.voucher = { amount: need.toString(), signature };
  book.save();
  return { amount: need, signature };
}

/**
 * Checks a paid answer against what was sent and paid, and keeps its receipt. Throws ProviderError if the provider
 * ran something else, charged too much, or the receipt isn't signed by the operator's key.
 */
export function acceptAnswer(
  book: TabBook,
  channelId: bigint,
  sent: OllamaRequest,
  hold: bigint,
  answer: PaidAnswer,
  operatorKey: Uint8Array,
): bigint {
  const tab = book.tabs[channelId.toString()];
  const r = answer.receipt;
  const charged = BigInt(answer.charged);
  const total = BigInt(tab.spent) + charged;

  if (JSON.stringify(answer.request) !== JSON.stringify(sent)) throw new ProviderError('the provider ran a different request');
  if (charged > hold) throw new ProviderError(`charged ${charged}, more than the hold ${hold}`);
  if (r.channelId !== channelId.toString() || r.serviceNode.toLowerCase() !== tab.serviceNode.toLowerCase()) {
    throw new ProviderError('receipt is for another channel or service');
  }
  if (r.requestHash !== textHash(JSON.stringify(sent))) throw new ProviderError('receipt names another request');
  if (r.outputHash !== textHash(answer.output)) throw new ProviderError('receipt names another answer');
  if (BigInt(r.cumulativeAmount) !== total) throw new ProviderError(`receipt total ${r.cumulativeAmount}, receipts add up to ${total}`);
  if (tab.receipts.length && r.modelHash !== tab.receipts[0].modelHash) throw new ProviderError('the model changed during the channel');

  const receipt: Receipt = {
    channelId,
    serviceNode: tab.serviceNode,
    requestHash: r.requestHash,
    outputHash: r.outputHash,
    modelHash: r.modelHash,
    cumulativeAmount: total,
  };
  const digest = receiptDigest(BigInt(tab.chainId), tab.escrow, receipt);
  if (r.digest !== digest) throw new ProviderError('receipt digest is wrong');
  let signed = false;
  try {
    signed = verifyReceipt(digest, Buffer.from(r.signature, 'base64'), operatorKey);
  } catch {
    signed = false;
  }
  if (!signed) throw new ProviderError('receipt is not signed by the operator\'s key in ENS');

  tab.spent = total.toString();
  tab.receipts.push(r);
  book.save();
  return charged;
}

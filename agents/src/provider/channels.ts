// The provider's side of each channel: the newest voucher it holds and what the buyer has spent so far. Kept in
// a file (agents/.keys/provider-<service>.json), written before every answer: the newest voucher is the money.
//
// A call is served when the newest voucher covers everything spent so far plus this call's hold:
//     min(voucher, deposit) − spent  ≥  hold
// The buyer signs ahead (SLH-DSA takes ~1.7 s), so one voucher usually covers several calls.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bytesToHex, hexToBytes, keccak256, type Address, type Hex } from 'viem';

import { CTX_ERC1271 } from '../account/message.ts';
import { voucherDigest } from '../channel/voucher.ts';
import { verify } from '../pq/slhDsa.ts';

/** ChannelEscrow.Status */
export const OPEN = 1;

export type ChannelInfo = { buyer: Address; expiresAt: number; status: number; payee: Address; serviceNode: Hex; deposit: bigint };

/** What the provider reads from Hedera. */
export interface Escrow {
  channelOf(channelId: bigint): Promise<ChannelInfo>;
  /** The buyer's SLH-DSA key if it is an AgentAccount; null for any other wallet. */
  pqKeyOf(buyer: Address): Promise<Uint8Array | null>;
  /** ECDSA, or ERC-1271 for a contract wallet that isn't an AgentAccount. */
  verifyWallet(buyer: Address, digest: Hex, signature: Hex): Promise<boolean>;
}

export type Entry = {
  buyer: Address;
  deposit: string;
  expiresAt: number;
  spent: string;
  voucher?: { amount: string; signature: string /* base64 */ };
  /** The close transaction, once settled. */
  closed?: string;
};

/** A refusal the buyer can act on; `reason` goes into the 402's `error`. */
export class PaymentError extends Error {
  readonly reason: string;
  readonly entry?: Entry;
  constructor(reason: string, entry?: Entry) {
    super(reason);
    this.reason = reason;
    this.entry = entry;
  }
}

export type Service = { name: string; node: Hex; payee: Address; escrow: Address; chainId: bigint };

export const CLOSE_MARGIN_SECONDS = 15 * 60;

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** What the newest voucher still allows. */
export function creditOf(e: Entry): bigint {
  const voucher = e.voucher ? BigInt(e.voucher.amount) : 0n;
  return min(voucher, BigInt(e.deposit)) - BigInt(e.spent);
}

export class Ledger {
  readonly channels: Record<string, Entry>;
  private readonly file: string | null;
  constructor(file: string | null) {
    this.file = file;
    this.channels = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).channels : {};
  }

  static at(url: URL): Ledger {
    return new Ledger(fileURLToPath(url));
  }

  /** Write to a temporary file, then rename: a crash never leaves half a file. */
  save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ channels: this.channels }, null, 2) + '\n', { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }
}

export class Channels {
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly pqKeys = new Map<string, Uint8Array | null>();
  private readonly checked = new Set<Hex>();

  private readonly service: Service;
  private readonly escrow: Escrow;
  readonly ledger: Ledger;
  private readonly now: () => number;

  constructor(service: Service, escrow: Escrow, ledger: Ledger, now: () => number = () => Math.floor(Date.now() / 1000)) {
    this.service = service;
    this.escrow = escrow;
    this.ledger = ledger;
    this.now = now;
  }

  /** Runs `fn` with this channel to itself: one call at a time per channel, so spending is never counted twice. */
  async with<T>(channelId: bigint, fn: () => Promise<T>): Promise<T> {
    const key = channelId.toString();
    const before = this.locks.get(key) ?? Promise.resolve();
    const run = before.then(fn, fn);
    const settled = run.catch(() => {});
    this.locks.set(key, settled);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === settled) this.locks.delete(key);
    }
  }

  /** Checks a voucher and keeps it if it is the newest. Returns the channel's entry. Throws PaymentError. */
  async accept(channelId: bigint, cumulativeAmount: bigint, signature: Uint8Array): Promise<Entry> {
    const entry = await this.entry(channelId);
    if (entry.closed) throw new PaymentError('channel_closed', entry);
    if (this.now() > entry.expiresAt - CLOSE_MARGIN_SECONDS) throw new PaymentError('channel_expiring', entry);

    const { node, escrow, chainId } = this.service;
    const digest = voucherDigest(chainId, escrow, { channelId, serviceNode: node, cumulativeAmount });
    const seen = keccak256(new Uint8Array([...hexToBytes(digest), ...signature]));
    if (!this.checked.has(seen)) {
      if (!(await this.signedByBuyer(entry.buyer, digest, signature))) throw new PaymentError('invalid_voucher', entry);
      this.checked.add(seen);
    }

    if (!entry.voucher || cumulativeAmount > BigInt(entry.voucher.amount)) {
      entry.voucher = { amount: cumulativeAmount.toString(), signature: Buffer.from(signature).toString('base64') };
      this.ledger.save();
    }
    return entry;
  }

  /** Adds `amount` to what the channel has spent, and saves. */
  charge(entry: Entry, amount: bigint): void {
    entry.spent = (BigInt(entry.spent) + amount).toString();
    this.ledger.save();
  }

  /** The channel's entry, read from the escrow the first time. Refuses channels that aren't for this service. */
  private async entry(channelId: bigint): Promise<Entry> {
    const known = this.ledger.channels[channelId.toString()];
    if (known) return known;
    const c = await this.escrow.channelOf(channelId);
    if (c.status !== OPEN) throw new PaymentError('channel_not_open');
    if (c.serviceNode.toLowerCase() !== this.service.node.toLowerCase()) throw new PaymentError('wrong_service');
    if (c.payee.toLowerCase() !== this.service.payee.toLowerCase()) throw new PaymentError('wrong_payee');
    const entry: Entry = { buyer: c.buyer, deposit: c.deposit.toString(), expiresAt: c.expiresAt, spent: '0' };
    this.ledger.channels[channelId.toString()] = entry;
    this.ledger.save();
    return entry;
  }

  /** An AgentAccount buyer: SLH-DSA under CTX_ERC1271, checked here in ~2 ms. Any other wallet: ECDSA / ERC-1271. */
  private async signedByBuyer(buyer: Address, digest: Hex, signature: Uint8Array): Promise<boolean> {
    if (!this.pqKeys.has(buyer)) this.pqKeys.set(buyer, await this.escrow.pqKeyOf(buyer));
    const pk = this.pqKeys.get(buyer);
    try {
      if (pk) return verify(signature, hexToBytes(digest), pk, CTX_ERC1271);
      return await this.escrow.verifyWallet(buyer, digest, bytesToHex(signature));
    } catch {
      return false;
    }
  }
}

// Reading the vault topic back from Hedera's mirror node. A record over 1 KB is split by the SDK into chunks, each
// its own HCS message; the mirror node returns them separately, tagged with the first chunk's transaction, so they
// are joined here before decoding.

import { decodeLocked, fromBase64, type LockedKit } from './format.ts';

export type MirrorMessage = {
  consensus_timestamp: string;
  sequence_number: number;
  message: string;
  chunk_info?: { initial_transaction_id?: { account_id?: string; transaction_valid_start?: string; nonce?: number }; number: number; total: number } | null;
};

export type VaultEntry = LockedKit & { sequence: number; at: string };

/** Every well-formed vault record in `messages`, oldest first. Incomplete chunk groups are skipped. */
export function recordsFromMessages(messages: MirrorMessage[]): VaultEntry[] {
  const groups = new Map<string, MirrorMessage[]>();
  for (const m of messages) {
    const c = m.chunk_info;
    const t = c?.initial_transaction_id;
    const key = c && c.total > 1 && t ? `${t.account_id}@${t.transaction_valid_start}#${t.nonce ?? 0}` : `seq:${m.sequence_number}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const out: VaultEntry[] = [];
  for (const parts of groups.values()) {
    const total = parts[0].chunk_info?.total ?? 1;
    const sorted = [...parts].sort((a, b) => (a.chunk_info?.number ?? 1) - (b.chunk_info?.number ?? 1));
    if (sorted.length !== total || sorted.some((p, i) => (p.chunk_info?.number ?? 1) !== i + 1)) continue;
    const bytes = new Uint8Array(sorted.flatMap((p) => [...fromBase64(p.message)]));
    const r = decodeLocked(bytes);
    if (r) out.push({ ...r, sequence: sorted[0].sequence_number, at: sorted[sorted.length - 1].consensus_timestamp });
  }
  return out.sort((a, b) => a.sequence - b.sequence);
}

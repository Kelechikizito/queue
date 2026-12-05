// Finds the buyer's receipts on the service's HCS topic, through the public mirror node. Each message is one JSON
// line (provider/hcs.ts); its `receipt` is the digest of the receipt the buyer holds, signed.

import type { Hex } from 'viem';

import { MIRROR } from '../provider/hcs.ts';

export type Logged = { digest: Hex; sequence: number; timestamp: string };

/** The digests among `wanted` that are on `topic`, with where they landed. Reads the newest `limit` messages. */
export async function findOnTopic(topic: string, wanted: Hex[], limit = 100, fetchFn: typeof fetch = fetch): Promise<Map<Hex, Logged>> {
  const want = new Set(wanted.map((d) => d.toLowerCase()));
  const found = new Map<Hex, Logged>();
  const res = await fetchFn(`${MIRROR}/api/v1/topics/${topic}/messages?order=desc&limit=${limit}`);
  if (!res.ok) throw new Error(`mirror node ${res.status} for topic ${topic}`);
  const { messages } = (await res.json()) as { messages: { message: string; sequence_number: number; consensus_timestamp: string }[] };
  for (const m of messages) {
    try {
      const line = JSON.parse(Buffer.from(m.message, 'base64').toString('utf8')) as { receipt?: string };
      const d = line.receipt?.toLowerCase() as Hex | undefined;
      if (d && want.has(d)) found.set(d, { digest: d, sequence: m.sequence_number, timestamp: m.consensus_timestamp });
    } catch {
      // not one of ours
    }
  }
  return found;
}

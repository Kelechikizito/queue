// The Namer's retry queue. A step can fail for reasons that pass (a node times out, a nonce clashes, Sepolia's gas
// jumps), and before this the Namer logged the error and moved on for good: an agent could end up with one service
// named and the next never done. Now the failed event is kept in the Namer's state file and tried again on later
// polls, waiting longer each time. Every step of naming checks the chain first, so a retry continues where the
// failure stopped. After the last try the event is dropped and logged, so one bad registration can't retry forever.

/** Waits between tries: the first retry comes on the next poll, the last about three hours after the failure. */
export const RETRY_DELAYS_MS = [15_000, 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000, 60 * 60_000, 60 * 60_000] as const;

/** One event that failed: where to find its log again, how many times it failed, and when to try next. */
export type Failed = { tx: string; block: string; logIndex: number; attempts: number; nextAt: number; error: string };

export const keyOf = (f: { tx: string; logIndex: number }) => `${f.tx.toLowerCase()}#${f.logIndex}`;

/**
 * Records a failure. Returns the new queue, and `gaveUp` when this was the last try (the event is then dropped).
 * A second failure of the same event updates its entry rather than adding another.
 */
export function recordFailure(
  queue: Failed[],
  event: { tx: string; block: bigint | string; logIndex: number },
  error: string,
  now: number,
): { queue: Failed[]; gaveUp: boolean; entry: Failed } {
  const key = keyOf(event);
  const before = queue.find((f) => keyOf(f) === key);
  const attempts = (before?.attempts ?? 0) + 1;
  const rest = queue.filter((f) => keyOf(f) !== key);
  const entry: Failed = {
    tx: event.tx,
    block: event.block.toString(),
    logIndex: event.logIndex,
    attempts,
    nextAt: now + (RETRY_DELAYS_MS[attempts - 1] ?? 0),
    error: error.slice(0, 300),
  };
  if (attempts > RETRY_DELAYS_MS.length) return { queue: rest, gaveUp: true, entry };
  return { queue: [...rest, entry], gaveUp: false, entry };
}

/** The events whose next try is due, oldest block first. */
export function due(queue: Failed[], now: number): Failed[] {
  return queue.filter((f) => f.nextAt <= now).sort((a, b) => (BigInt(a.block) < BigInt(b.block) ? -1 : BigInt(a.block) > BigInt(b.block) ? 1 : a.logIndex - b.logIndex));
}

/** Drops an event that has now gone through. */
export const succeeded = (queue: Failed[], event: { tx: string; logIndex: number }): Failed[] => queue.filter((f) => keyOf(f) !== keyOf(event));

/** Reads the `failed` list from the state file's JSON; anything malformed is ignored. */
export function parseFailed(raw: unknown): Failed[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (f): f is Failed =>
      typeof f?.tx === 'string' &&
      typeof f.block === 'string' &&
      /^\d+$/.test(f.block) &&
      Number.isInteger(f.logIndex) &&
      Number.isInteger(f.attempts) &&
      typeof f.nextAt === 'number',
  );
}

// Copied from agents/src/provider/price.ts (Vercel builds only frontend/). Keep the two in step.

// What a call costs. A service's price is the text in its registration file (and its ENS `queue.price`):
//   "0.002 USDC / 1k tokens"   per token, for a model: 2,000 units per 1,000 tokens (USDC has 6 decimals)
//   "0.01 USDC / call"         a flat price per call, for a service whose work isn't one model's tokens (a swarm)

export type Price = { per: '1k tokens' | 'call'; units: bigint };

const PRICE = /^(\d+)(?:\.(\d{1,6}))? USDC \/ (1k tokens|call)$/;

/** "0.002 USDC / 1k tokens" → { per: '1k tokens', units: 2000n }. */
export function parsePrice(text: string): Price {
  const m = PRICE.exec(text);
  if (!m) throw new Error(`price must look like "0.002 USDC / 1k tokens" or "0.01 USDC / call", not "${text}"`);
  const units = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'));
  if (units === 0n) throw new Error('price is zero');
  return { per: m[3] as Price['per'], units };
}

export const samePrice = (a: Price, b: Price): boolean => a.per === b.per && a.units === b.units;

/** The cost of `tokens` tokens at `per1k` units per 1,000, rounded up to a whole unit. */
export function costOf(tokens: number, per1k: bigint): bigint {
  return (BigInt(tokens) * per1k + 999n) / 1000n;
}

/**
 * The most a call can cost, held before it runs. Per token: every token is at least one byte, so the prompt's byte
 * length bounds its tokens; `TEMPLATE_TOKENS` covers the chat template's own tokens. Per call: the price.
 */
export const TEMPLATE_TOKENS = 64;
export function holdFor(promptBytes: number, maxTokens: number, price: Price): bigint {
  return price.per === 'call' ? price.units : costOf(promptBytes + TEMPLATE_TOKENS + maxTokens, price.units);
}

/** What a finished call is charged: the tokens it used (per token) or the price (per call), never more than the hold. */
export function chargeFor(tokens: number, hold: bigint, price: Price): bigint {
  const used = price.per === 'call' ? price.units : costOf(tokens, price.units);
  return used < hold ? used : hold;
}

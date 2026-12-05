// What a call costs. A service's price is the text in its registration file (and its ENS `queue.price`), e.g.
// "0.002 USDC / 1k tokens". USDC has 6 decimals, so that is 2,000 units per 1,000 tokens: 2 units a token.

const PRICE = /^(\d+)(?:\.(\d{1,6}))? USDC \/ 1k tokens$/;

/** "0.002 USDC / 1k tokens" → 2000n: USDC units (6 decimals) per 1,000 tokens. */
export function parsePrice(text: string): bigint {
  const m = PRICE.exec(text);
  if (!m) throw new Error(`price must look like "0.002 USDC / 1k tokens", not "${text}"`);
  const units = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'));
  if (units === 0n) throw new Error('price is zero');
  return units;
}

/** The cost of `tokens` tokens, rounded up to a whole unit. */
export function costOf(tokens: number, per1k: bigint): bigint {
  return (BigInt(tokens) * per1k + 999n) / 1000n;
}

/**
 * The most a call can cost, held before it runs. Every token is at least one byte, so the prompt's byte length
 * bounds its tokens; `TEMPLATE_TOKENS` covers the chat template's own tokens. The call is then charged what it
 * really used, never more than this.
 */
export const TEMPLATE_TOKENS = 64;
export function holdFor(promptBytes: number, maxTokens: number, per1k: bigint): bigint {
  return costOf(promptBytes + TEMPLATE_TOKENS + maxTokens, per1k);
}

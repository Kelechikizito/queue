// SLH-DSA-SHA2-128s (FIPS 205) signing for Queue agents, through @noble/post-quantum.
// Signatures from here are checked on Hedera by contract/src/crypto/SlhDsaStepVerifier.sol.

import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';

export const PK_BYTES = 32;
export const SK_BYTES = 64;
export const SIG_BYTES = 7_856;

export type KeyPair = { publicKey: Uint8Array; secretKey: Uint8Array };

/** New key pair. Pass a 48-byte seed only in tests; real keys use fresh randomness. */
export function keygen(seed?: Uint8Array): KeyPair {
  return slh_dsa_sha2_128s.keygen(seed);
}

/**
 * Signs `message` under `context` (at most 255 bytes, as the contract enforces).
 * Hedged by default: fresh randomness each time, so signing the same message twice gives two
 * different signatures. That also gives the planner a second chance if one signature is unusually
 * heavy (see stepPlan.ts). `deterministic: true` is for test fixtures only.
 */
export function sign(
  message: Uint8Array,
  secretKey: Uint8Array,
  context: Uint8Array,
  opts: { deterministic?: boolean } = {},
): Uint8Array {
  if (context.length > 255) throw new Error('context longer than 255 bytes');
  return slh_dsa_sha2_128s.sign(message, secretKey, {
    context,
    extraEntropy: opts.deterministic ? false : undefined,
  });
}

export function verify(sig: Uint8Array, message: Uint8Array, publicKey: Uint8Array, context: Uint8Array): boolean {
  return slh_dsa_sha2_128s.verify(sig, message, publicKey, { context });
}

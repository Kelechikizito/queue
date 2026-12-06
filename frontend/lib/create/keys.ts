// A new agent's keys, made in the browser (checkpoint 22b), the same two `node src/keys.ts <label>` makes:
//   - the SLH-DSA key pair: the agent's quantum-safe key, which signs every call its account makes
//   - the record key: an ordinary key that may only update the service's price and endpoint in ENS
// They never leave the browser except in the kit the person downloads. The server sees the public key only.

import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { bytesToHex, hexToBytes, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { CTX_ERC1271, type Kit, type Registration } from './agent.ts';
import { planSteps } from './stepPlan.ts';

export type NewKeys = { agent: { publicKey: Hex; secretKey: Hex }; record: { privateKey: Hex; address: Hex } };

export function makeKeys(): NewKeys {
  const k = slh_dsa_sha2_128s.keygen();
  const privateKey = generatePrivateKey();
  return {
    agent: { publicKey: bytesToHex(k.publicKey), secretKey: bytesToHex(k.secretKey) },
    record: { privateKey, address: privateKeyToAccount(privateKey).address },
  };
}

/**
 * Signs the consent digest under the ERC-1271 context. Signing is randomised, so a signature whose check happens to
 * be too heavy for Hedera's per-transaction SHA-256 cap is simply signed again (the planner says which).
 */
export function signConsent(secretKey: Hex, digest: Hex): Hex {
  const sk = hexToBytes(secretKey);
  const msg = hexToBytes(digest);
  const pk = sk.slice(32); // SLH-DSA's secret key ends with the public key
  for (let tries = 0; tries < 5; tries++) {
    const sig = slh_dsa_sha2_128s.sign(msg, sk, { context: CTX_ERC1271 });
    try {
      planSteps(pk, msg, CTX_ERC1271, sig);
      return bytesToHex(sig);
    } catch {
      // too heavy for one step: sign again
    }
  }
  throw new Error('Could not make a consent signature Hedera can check. Try again.');
}

export const kitOf = (keys: NewKeys, registration: Registration): Kit => ({
  kind: 'queue-agent-kit/v1',
  label: registration.queue.label,
  agent: keys.agent,
  record: keys.record as Kit['record'],
  registration,
});

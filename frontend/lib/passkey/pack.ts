// Turns what a browser's passkey returns into what the account contract checks. Pure: no browser calls here, so a
// script can feed it a software key's assertion and Foundry can check the result (contract/test/integration/
// PasskeyFixtureTest.t.sol). Imports only viem, so Node can run it directly.
//
//   sign up  navigator.credentials.create → getPublicKey() (SPKI) → the guardian's (x, y)
//   sign     navigator.credentials.get    → authenticatorData, clientDataJSON, a DER signature
//            → OpenZeppelin's WebAuthn.WebAuthnAuth { r, s, challengeIndex, typeIndex, authenticatorData, clientDataJSON }

import { bytesToHex, hexToBytes, type Hex } from 'viem';

/** The P-256 group order. P256.verify accepts only s ≤ N/2 (the "low-s" form). */
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

export type WebAuthnAuth = {
  r: Hex;
  s: Hex;
  challengeIndex: bigint;
  typeIndex: bigint;
  authenticatorData: Hex;
  clientDataJSON: string;
};

/** A P-256 public key in SPKI form (91 bytes) → its (x, y). */
export function spkiToXY(spki: Uint8Array): { x: Hex; y: Hex } {
  const point = spki.subarray(spki.length - 65);
  if (spki.length !== 91 || point[0] !== 0x04) throw new Error('not an uncompressed P-256 public key');
  return { x: bytesToHex(point.subarray(1, 33)), y: bytesToHex(point.subarray(33, 65)) };
}

/** A DER signature (what WebAuthn returns) → r and s as 32 bytes each, s in its low form. */
export function derToRS(der: Uint8Array): { r: Hex; s: Hex } {
  const int = (at: number): [bigint, number] => {
    if (der[at] !== 0x02) throw new Error('bad DER signature');
    const len = der[at + 1];
    return [BigInt(bytesToHex(der.subarray(at + 2, at + 2 + len))), at + 2 + len];
  };
  if (der[0] !== 0x30) throw new Error('bad DER signature');
  const [r, next] = int(2);
  let [s] = int(next);
  if (s > N / 2n) s = N - s;
  const hex32 = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}` as Hex;
  return { r: hex32(r), s: hex32(s) };
}

/** base64url without padding: how WebAuthn writes the challenge into clientDataJSON. */
export function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function indexOfBytes(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/**
 * Packs a passkey assertion for `WebAuthn.verify`. Checks first that the browser signed `challenge` and a `get`
 * (not a sign-up), so a wrong signature fails here rather than costing a reverted transaction.
 */
export function packAssertion(a: {
  challenge: Hex;
  authenticatorData: Uint8Array;
  clientDataJSON: Uint8Array;
  signature: Uint8Array;
}): WebAuthnAuth {
  const enc = new TextEncoder();
  const challengeIndex = indexOfBytes(a.clientDataJSON, enc.encode(`"challenge":"${base64url(hexToBytes(a.challenge))}"`));
  if (challengeIndex < 0) throw new Error('the passkey signed a different challenge');
  const typeIndex = indexOfBytes(a.clientDataJSON, enc.encode('"type":"webauthn.get"'));
  if (typeIndex < 0) throw new Error('not a passkey sign-in assertion');
  if (a.authenticatorData.length < 37 || (a.authenticatorData[32] & 0x05) !== 0x05) {
    throw new Error('the passkey did not verify you (fingerprint, face or PIN)');
  }
  const { r, s } = derToRS(a.signature);
  return {
    r,
    s,
    challengeIndex: BigInt(challengeIndex),
    typeIndex: BigInt(typeIndex),
    authenticatorData: bytesToHex(a.authenticatorData),
    clientDataJSON: new TextDecoder().decode(a.clientDataJSON),
  };
}

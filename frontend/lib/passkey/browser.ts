// The browser half of the passkey: sign up (make a P-256 key on this device) and sign a challenge with it.
// The key never leaves the device's secure hardware; the page keeps only its credential id and public key.

import type { Hex } from 'viem';
import { hexToBytes } from 'viem';

import { packAssertion, spkiToXY, type WebAuthnAuth } from './pack';

export type Passkey = { credentialId: string; x: Hex; y: Hex; createdAt: string };

const STORE = 'queue.passkey';

const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const CHANGED = 'queue-passkey-changed';

/** For useSyncExternalStore: the saved passkey's raw text (stable between changes), and change events. */
export const passkeyStore = {
  subscribe(onChange: () => void) {
    window.addEventListener('storage', onChange);
    window.addEventListener(CHANGED, onChange);
    return () => {
      window.removeEventListener('storage', onChange);
      window.removeEventListener(CHANGED, onChange);
    };
  },
  snapshot: () => localStorage.getItem(STORE),
  serverSnapshot: () => null,
};

export function parsePasskey(raw: string | null): Passkey | null {
  try {
    return raw ? (JSON.parse(raw) as Passkey) : null;
  } catch {
    return null;
  }
}

export function forgetPasskey(): void {
  localStorage.removeItem(STORE);
  window.dispatchEvent(new Event(CHANGED));
}

/** Makes a passkey (fingerprint, face or PIN required) and returns its public key: the account's guardian. */
export async function enroll(label: string): Promise<Passkey> {
  if (!window.PublicKeyCredential) throw new Error('This browser has no passkeys.');
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'Queue guardian' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: label, displayName: label },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // ES256: P-256, the curve the account checks
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('No passkey was made.');
  const spki = (cred.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!spki) throw new Error('This browser did not share the passkey\'s public key.');
  const { x, y } = spkiToXY(new Uint8Array(spki));
  const key: Passkey = { credentialId: b64url(cred.rawId), x, y, createdAt: new Date().toISOString() };
  localStorage.setItem(STORE, JSON.stringify(key));
  window.dispatchEvent(new Event(CHANGED));
  return key;
}

/** Signs the account's 32-byte challenge with the passkey and packs it for the contract. */
export async function signChallenge(key: Passkey, challenge: Hex): Promise<WebAuthnAuth> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: new Uint8Array(hexToBytes(challenge)),
      allowCredentials: [{ type: 'public-key', id: fromB64url(key.credentialId) }],
      userVerification: 'required',
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('The passkey did not sign.');
  const r = cred.response as AuthenticatorAssertionResponse;
  return packAssertion({
    challenge,
    authenticatorData: new Uint8Array(r.authenticatorData),
    clientDataJSON: new Uint8Array(r.clientDataJSON),
    signature: new Uint8Array(r.signature),
  });
}

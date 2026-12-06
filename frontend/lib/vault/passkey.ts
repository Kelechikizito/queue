// The browser side of the key vault: make a passkey for an agent's keys, and get its secret back later. The secret
// comes from WebAuthn's PRF extension: the passkey turns a fixed input into 32 bytes that only it can produce, and
// they never leave this device. A passkey only works on the site that made it.

import { PRF_INPUT } from './format.ts';

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: BufferSource } } };

const NO_PRF =
  "This passkey can't lock keys (it doesn't support the PRF extension). Use a recent Chrome, Safari or Edge with the " +
  "device's built-in passkeys (iCloud Keychain, Google Password Manager or Windows Hello), or a security key that supports PRF.";

const asBytes = (b: BufferSource) => (b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength).slice());
const prfOf = (c: PublicKeyCredential) => (c.getClientExtensionResults() as PrfResults).prf;

export function passkeysAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined' && !!navigator.credentials;
}

/** Makes a new passkey for `<label>.queue.eth`'s keys and returns its id and its PRF secret. */
export async function newVaultPasskey(label: string): Promise<{ credentialId: Uint8Array; secret: Uint8Array }> {
  if (!passkeysAvailable()) throw new Error("This browser can't make passkeys.");
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Queue' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: `${label}.queue.eth`, displayName: `${label}.queue.eth agent keys` },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      extensions: { prf: { eval: { first: PRF_INPUT } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('No passkey was made.');
  const credentialId = new Uint8Array(cred.rawId);

  // Some browsers return the secret when the passkey is made; others only say PRF is on, and give it on first use.
  const prf = prfOf(cred);
  if (prf?.results?.first) return { credentialId, secret: asBytes(prf.results.first) };
  if (prf?.enabled === false) throw new Error(NO_PRF);
  const again = await passkeySecret([credentialId]);
  return { credentialId, secret: again.secret };
}

/** Asks for one of `credentialIds` (the person picks) and returns which one and its PRF secret. */
export async function passkeySecret(credentialIds: Uint8Array[]): Promise<{ credentialId: Uint8Array; secret: Uint8Array }> {
  if (!passkeysAvailable()) throw new Error("This browser can't use passkeys.");
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: credentialIds.map((id) => ({ type: 'public-key' as const, id: id as Uint8Array<ArrayBuffer> })),
      userVerification: 'required',
      extensions: { prf: { eval: { first: PRF_INPUT } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('No passkey was used.');
  const first = prfOf(cred)?.results?.first;
  if (!first) throw new Error(NO_PRF);
  return { credentialId: new Uint8Array(cred.rawId), secret: asBytes(first) };
}

// The key vault's locked kit: an agent's kit, encrypted in the browser with a secret only the creator's passkey can
// produce (WebAuthn's PRF extension), then posted to a Hedera Consensus Service topic. Queue stores and relays the
// locked bytes but never sees the secret, so it can't read the keys. Used in the browser and on the server, so only
// Web Crypto and Compression Streams here, both built into browsers and Node.
//
// One record, as bytes:
//   "QKV1" | label length (1) | label | credential id length (1) | credential id | iv (12) | ciphertext
// The ciphertext is AES-256-GCM over the gzipped kit JSON. Everything before the iv is the additional data, so a
// record can't be moved to another name or passkey without failing to decrypt.

const MAGIC = new TextEncoder().encode('QKV1');
const IV_BYTES = 12;
/** The largest record the vault takes; a kit with several services gzips to well under this. */
export const MAX_RECORD_BYTES = 3_000;

/** The PRF input: the same for every vault record, so any of a person's Queue passkeys gives one secret per passkey. */
export const PRF_INPUT = new TextEncoder().encode('queue-kit-vault/v1 prf input');

export type LockedKit = { label: string; credentialId: Uint8Array; iv: Uint8Array; ciphertext: Uint8Array };

/** One DNS label, lowercase: the same rule as everywhere else in Queue. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const enc = new TextEncoder();
const dec = new TextDecoder();
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;

function header(label: string, credentialId: Uint8Array): Uint8Array {
  const l = enc.encode(label);
  return new Uint8Array([...MAGIC, l.length, ...l, credentialId.length, ...credentialId]);
}

export function encodeLocked(r: LockedKit): Uint8Array {
  return new Uint8Array([...header(r.label, r.credentialId), ...r.iv, ...r.ciphertext]);
}

/** Null for anything that isn't a well-formed vault record (other messages on the topic are skipped). */
export function decodeLocked(bytes: Uint8Array): LockedKit | null {
  if (bytes.length > MAX_RECORD_BYTES || bytes.length < MAGIC.length + 2) return null;
  if (MAGIC.some((b, i) => bytes[i] !== b)) return null;
  let i = MAGIC.length;
  const labelLen = bytes[i++];
  const label = dec.decode(bytes.subarray(i, i + labelLen));
  i += labelLen;
  if (!LABEL.test(label) || i >= bytes.length) return null;
  const credLen = bytes[i++];
  if (credLen < 16) return null;
  const credentialId = bytes.slice(i, i + credLen);
  i += credLen;
  const iv = bytes.slice(i, i + IV_BYTES);
  const ciphertext = bytes.slice(i + IV_BYTES);
  if (credentialId.length !== credLen || iv.length !== IV_BYTES || ciphertext.length < 32) return null;
  return { label, credentialId, iv, ciphertext };
}

/** The AES key for one name, from the passkey's PRF output. */
async function aesKey(prf: Uint8Array, label: string): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey('raw', buf(prf), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('queue-kit-vault/v1'), info: enc.encode(label) },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([buf(bytes)]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Locks a kit (any JSON value) for `label`, with the PRF output of the passkey `credentialId`. */
export async function lockKit(kit: unknown, label: string, credentialId: Uint8Array, prf: Uint8Array): Promise<LockedKit> {
  if (!LABEL.test(label)) throw new Error(`bad name: ${label}`);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const plain = await pipe(enc.encode(JSON.stringify(kit)), new CompressionStream('gzip'));
  const key = await aesKey(prf, label);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: buf(header(label, credentialId)) }, key, buf(plain)),
  );
  const locked = { label, credentialId, iv, ciphertext };
  if (encodeLocked(locked).length > MAX_RECORD_BYTES) throw new Error('This kit is too large to save in the vault. Remove a service or shorten the descriptions.');
  return locked;
}

/** Unlocks a record with the PRF output of its passkey. Throws if the passkey, name or bytes are wrong. */
export async function unlockKit(r: LockedKit, prf: Uint8Array): Promise<unknown> {
  const key = await aesKey(prf, r.label);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(r.iv), additionalData: buf(header(r.label, r.credentialId)) }, key, buf(r.ciphertext));
  } catch {
    throw new Error("This passkey can't unlock these keys.");
  }
  return JSON.parse(dec.decode(await pipe(new Uint8Array(plain), new DecompressionStream('gzip'))));
}

export const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

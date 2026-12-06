// Creating an agent from the browser (checkpoint 22b): what the page and the consent route share. Runs in both.
// The registration rules are copied from agents/src/namer/registration.ts, and the account and consent rules from
// agents/src/account/message.ts and agents/src/ens/consent.ts (Vercel builds only frontend/). scripts/create.test.mts
// checks each copy against the original.

import { p256 } from '@noble/curves/nist.js';
import { getAddress, isAddress, parseAbi, type Address, type Hex } from 'viem';

import { consentDigest } from '../queue/consent.ts';

/** Where an agent's bond goes, and the most it may be (the factory's minimum). */
export const BOND_MANAGER: Address = '0x0a290ec6A169850D927163E8448Efe384eBE110E';
export const MIN_BOND = 1_000_000n;
/** SlhDsaStepVerifier: checks an SLH-DSA signature in steps (kept from checkpoint 10). */
export const VERIFIER: Address = '0xE61137F388DB84725338cD4376849893C1868cfE';

/** A new agent's spending policy, as `make create-agent` gives it: 2 USDC a channel, 5 a day, 2 per approval. */
export const POLICY = { maxChannel: 2_000_000n, dailyLimit: 5_000_000n, maxApproval: 2_000_000n } as const;
/** No passkey guardian: held calls can only expire or be cancelled. */
export const NO_GUARDIAN = { x: `0x${'00'.repeat(32)}` as Hex, y: `0x${'00'.repeat(32)}` as Hex } as const;

/** A passkey's P-256 public key: approves held calls, tightens the policy, freezes. Part of the account's address. */
export type Guardian = { x: Hex; y: Hex };

const WORD = /^0x[0-9a-fA-F]{64}$/;

/** The guardian as the account would take it (none, or a point on P-256, as `AgentAccount` checks), or null. */
export function guardianOf(g: unknown): Guardian | null {
  if (g === undefined || g === null) return { ...NO_GUARDIAN };
  const { x, y } = g as { x?: unknown; y?: unknown };
  if (typeof x !== 'string' || typeof y !== 'string' || !WORD.test(x) || !WORD.test(y)) return null;
  if (BigInt(x) === 0n && BigInt(y) === 0n) return { ...NO_GUARDIAN };
  try {
    p256.Point.fromAffine({ x: BigInt(x), y: BigInt(y) }).assertValidity();
  } catch {
    return null;
  }
  return { x: x.toLowerCase() as Hex, y: y.toLowerCase() as Hex };
}

/** Every Queue consent lapses with queue.eth itself: 2027-12-04 (agents/src/ens/consent.ts CONSENT_EXPIRES_AT). */
export const CONSENT_EXPIRES_AT = 1_827_878_400n;
/** The context an AgentAccount's key signs ERC-1271 approvals under (AgentAccount.sol). */
export const CTX_ERC1271 = new TextEncoder().encode('queue/agent-account/erc1271/v1');

export const factoryAbi = parseAbi([
  'struct Policy { uint64 maxChannel; uint64 dailyLimit; uint64 maxApproval; }',
  'struct Guardian { bytes32 x; bytes32 y; }',
  'function create(bytes pk, string agentURI, uint256 bond, Policy policy, Guardian guardian) returns (address)',
  'function accountOf(address operator, bytes pk, string agentURI, Policy policy, Guardian guardian) view returns (address)',
]);

export const erc20Abi = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
]);

export const verifierAbi = parseAbi([
  'function start(bytes pk, bytes message, bytes ctx, bytes head, uint8 layers) returns (bytes32, uint8)',
  'function resume(bytes32 jobId, bytes pk, bytes chunk, uint8 layers) returns (uint8)',
  'function isVerified(bytes pk, bytes ctx, bytes message) view returns (bool)',
  'event Stepped(bytes32 indexed jobId, uint8 nextLayer)',
  'event Verified(bytes32 indexed messageKey, bytes32 indexed jobId)',
  'event Rejected(bytes32 indexed messageKey, bytes32 indexed jobId)',
]);

export const REGISTRATION_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';

export type ServiceSpec = { label: string; context: string; x402: string; model?: string; price?: string; hcsTopic?: string };

export type Registration = {
  type: typeof REGISTRATION_TYPE;
  name: string;
  description: string;
  image?: string;
  services: { name: string; endpoint: string }[];
  active: boolean;
  queue: { label: string; ensOwner: Address; recordKey: Address; services: ServiceSpec[] };
};

/** One DNS label, lowercase: letters, digits and inner hyphens, 1–63 characters. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const isLabel = (label: string): boolean => LABEL.test(label);

/** What the page asks for, before the keys and the wallet fill in the rest. */
export type Draft = { label: string; description: string; services: Omit<ServiceSpec, 'hcsTopic'>[] };

/** The registration file, as `agents/registrations/<label>.json` holds it. */
export function buildRegistration(d: Draft, ensOwner: Address, recordKey: Address): Registration {
  return validate({
    type: REGISTRATION_TYPE,
    name: d.label,
    description: d.description,
    services: [{ name: 'ENS', endpoint: `${d.label}.queue.eth` }],
    active: true,
    queue: { label: d.label, ensOwner, recordKey, services: d.services.map((s) => ({ ...s })) },
  });
}

/** Same bytes as the agents' `toDataUri` (Buffer, UTF-8, base64): the account's address depends on them. */
export function toDataUri(r: Registration): string {
  const bytes = new TextEncoder().encode(JSON.stringify(r));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:application/json;base64,${btoa(bin)}`;
}

export function parseAgentUri(uri: string): Registration {
  const prefix = 'data:application/json;base64,';
  if (!uri.startsWith(prefix)) throw new Error('agentURI is not a base64 JSON data: URI');
  const bin = atob(uri.slice(prefix.length));
  return validate(JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))));
}

/** Throws on anything the Namer would refuse to write to ENS. Returns it with checksummed addresses. */
export function validate(raw: unknown): Registration {
  const r = raw as Registration;
  if (r?.type !== REGISTRATION_TYPE) throw new Error('not an ERC-8004 registration file');
  if (typeof r.name !== 'string' || typeof r.description !== 'string') throw new Error('name and description are required');
  const q = r.queue;
  if (!q || !isLabel(q.label)) throw new Error(`bad operator label: ${q?.label}`);
  if (!isAddress(q.ensOwner) || !isAddress(q.recordKey)) throw new Error('ensOwner and recordKey must be addresses');
  if (!Array.isArray(q.services)) throw new Error('queue.services must be a list');
  const seen = new Set<string>();
  for (const s of q.services) {
    if (!isLabel(s.label)) throw new Error(`bad service label: ${s.label}`);
    if (seen.has(s.label)) throw new Error(`service listed twice: ${s.label}`);
    seen.add(s.label);
    if (typeof s.context !== 'string' || typeof s.x402 !== 'string') throw new Error(`${s.label}: context and x402 are required`);
    if (s.hcsTopic !== undefined && !/^0\.0\.\d+$/.test(s.hcsTopic)) throw new Error(`${s.label}: hcsTopic must look like 0.0.123`);
  }
  return { ...r, queue: { ...q, ensOwner: getAddress(q.ensOwner), recordKey: getAddress(q.recordKey) } };
}

/** The ENSIP-28 digest the new account consents to: "<label>.queue.eth may list me, on Hedera, until 2027-12-04". */
export const agentConsentDigest = (label: string, account: Address): Hex =>
  consentDigest(`${label}.queue.eth`, account, CONSENT_EXPIRES_AT);

/** The files `make import-kit` installs: the agent's two keys and its registration. Secret: it holds both keys. */
export type Kit = {
  kind: 'queue-agent-kit/v1';
  label: string;
  agent: { publicKey: Hex; secretKey: Hex };
  record: { privateKey: Hex; address: Address };
  registration: Registration;
};

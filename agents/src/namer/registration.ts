// The operator's ERC-8004 registration file: the agentURI its AgentAccount registered on Hedera. The Namer reads
// everything it needs from it, so naming an operator needs no input outside the chain.
//
// Standard ERC-8004 fields (type, name, description, image, services) plus a `queue` section:
//   label      the operator's name under queue.eth (alice → alice.queue.eth)
//   ensOwner   the operator's Sepolia wallet: owns the name, may set its profile and addresses
//   recordKey  the agent runtime's Sepolia key: may set only queue.price, agent-context, agent-endpoint[x402]
//   services   what to list, each becoming <label>.<operator>.queue.eth and a QueueDirectory token
//
// Kept on-chain as a data: URI (ERC-8004 allows it), so there is nothing to host.

import { getAddress, isAddress, type Address } from 'viem';

export const REGISTRATION_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';

export type ServiceSpec = {
  label: string;
  context: string;
  x402: string;
  model?: string;
  price?: string;
  /** The HCS topic its receipts are posted to, e.g. 0.0.123456. */
  hcsTopic?: string;
};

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

export function isLabel(label: string): boolean {
  return LABEL.test(label);
}

export function toDataUri(registration: Registration): string {
  return `data:application/json;base64,${Buffer.from(JSON.stringify(registration)).toString('base64')}`;
}

/** Reads a registration from its agentURI. Only data: URIs: the Namer never fetches from the web. */
export function parseAgentUri(uri: string): Registration {
  const prefix = 'data:application/json;base64,';
  if (!uri.startsWith(prefix)) throw new Error('agentURI is not a base64 JSON data: URI');
  return validate(JSON.parse(Buffer.from(uri.slice(prefix.length), 'base64').toString('utf8')));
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

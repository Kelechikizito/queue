// The ENS records the Namer writes at registration, as PermissionedResolver setter calls. QueueRegistrar runs
// them with its root roles; it accepts only setText, setData and setAddress.

import { encodeFunctionData, parseAbi, type Address, type Hex } from 'viem';

import { COIN_TYPE_HEDERA, HEDERA_CHAIN_ID, IDENTITY_REGISTRY } from './config.ts';
import type { Registration, ServiceSpec } from './registration.ts';

export const resolverAbi = parseAbi([
  'function setText(bytes name, string key, string value)',
  'function setData(bytes name, string key, bytes value)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
]);

/** DNS wire format: each label prefixed by its length, then a zero byte. Names here are already normalized. */
export function dnsEncode(name: string): Hex {
  const bytes: number[] = [];
  for (const label of name.split('.')) {
    const b = Buffer.from(label, 'utf8');
    if (b.length === 0 || b.length > 63) throw new Error(`bad label in ${name}`);
    bytes.push(b.length, ...b);
  }
  bytes.push(0);
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

/** ERC-7930 interoperable address on an EVM chain: version 1, type EVM, chain reference, then the address. */
export function erc7930(chainId: bigint, address?: Address): Hex {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = `0${ref}`;
  const addr = address ? address.slice(2).toLowerCase() : '';
  const len = (n: number) => n.toString(16).padStart(2, '0');
  return `0x00010000${len(ref.length / 2)}${ref}${len(addr.length / 2)}${addr}`;
}

/** ENSIP-25: the name confirms it is entry `id` in `registry`. */
export function ensip25Key(registry: Address, id: bigint): string {
  return `agent-registration[${erc7930(HEDERA_CHAIN_ID, registry)}][${id}]`;
}

const text = (name: string, key: string, value: string): Hex =>
  encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [dnsEncode(name), key, value] });

const hederaAddr = (name: string, account: Address): Hex =>
  encodeFunctionData({ abi: resolverAbi, functionName: 'setAddress', args: [dnsEncode(name), COIN_TYPE_HEDERA, account] });

/** `alice.queue.eth`: profile, where it is paid on Hedera, its PQ key and its ERC-8004 link. */
export function operatorRecords(
  name: string,
  reg: Registration,
  account: Address,
  agentId: bigint,
  pk: Hex,
): Hex[] {
  const calls = [
    text(name, 'alias', reg.name),
    text(name, 'description', reg.description),
    hederaAddr(name, account),
    text(name, 'queue.pq-scheme', 'slh-dsa-sha2-128s'),
    text(name, 'queue.pq-pubkey', pk),
    text(name, ensip25Key(IDENTITY_REGISTRY, agentId), '1'),
  ];
  if (reg.image) calls.push(text(name, 'avatar', reg.image));
  return calls;
}

/** `llama-70b.alice.queue.eth`: what it does, how to call and pay it, and its QueueDirectory link. */
export function serviceRecords(
  name: string,
  svc: ServiceSpec,
  account: Address,
  directory: Address,
  tokenId: bigint,
): Hex[] {
  const calls = [
    text(name, 'agent-context', svc.context),
    text(name, 'agent-endpoint[x402]', svc.x402),
    hederaAddr(name, account),
    text(name, ensip25Key(directory, tokenId), '1'),
  ];
  if (svc.model) calls.push(text(name, 'queue.model', svc.model));
  if (svc.price) calls.push(text(name, 'queue.price', svc.price));
  if (svc.hcsTopic) calls.push(text(name, 'queue.hcs-topic', svc.hcsTopic));
  return calls;
}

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

/** USDC on Hedera testnet (an HTS token, by its EVM address). */
export const USDC_HEDERA: Address = '0x0000000000000000000000000000000000068cDa';

/**
 * ENSIP-31 `payment-preference`: the assets a name prefers to be paid in, each an ERC-7930 address (token contract
 * and chain), concatenated. Queue services are paid in USDC on Hedera testnet; HBAR is gas only.
 */
export const paymentPreference = (): Hex => erc7930(HEDERA_CHAIN_ID, USDC_HEDERA);

/** Splits an ERC-7930 v1 list (ENSIP-31). Null if any entry is malformed: then the whole record is ignored. */
export function parseErc7930List(value: Hex): { chainType: number; chainRef: bigint; address: Hex }[] | null {
  const b = Buffer.from(value.slice(2), 'hex');
  const out: { chainType: number; chainRef: bigint; address: Hex }[] = [];
  let i = 0;
  while (i < b.length) {
    if (i + 6 > b.length || b.readUInt16BE(i) !== 1) return null;
    const chainType = b.readUInt16BE(i + 2);
    const refLen = b[i + 4];
    if (i + 5 + refLen + 1 > b.length) return null;
    const ref = b.subarray(i + 5, i + 5 + refLen);
    const addrLen = b[i + 5 + refLen];
    const start = i + 6 + refLen;
    if (start + addrLen > b.length) return null;
    out.push({ chainType, chainRef: ref.length ? BigInt(`0x${ref.toString('hex')}`) : 0n, address: `0x${b.subarray(start, start + addrLen).toString('hex')}` });
    i = start + addrLen;
  }
  return out;
}

/** ENSIP-25: the name confirms it is entry `id` in `registry`. */
export function ensip25Key(registry: Address, id: bigint): string {
  return `agent-registration[${erc7930(HEDERA_CHAIN_ID, registry)}][${id}]`;
}

const data = (name: string, key: string, value: Hex): Hex =>
  encodeFunctionData({ abi: resolverAbi, functionName: 'setData', args: [dnsEncode(name), key, value] });

/** The ENSIP-31 record, as a setter call: written by the Namer at registration, or by the owner later. */
export const paymentPreferenceRecord = (name: string): Hex => data(name, 'payment-preference', paymentPreference());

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
    paymentPreferenceRecord(name),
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
    paymentPreferenceRecord(name),
  ];
  if (svc.model) calls.push(text(name, 'queue.model', svc.model));
  if (svc.price) calls.push(text(name, 'queue.price', svc.price));
  if (svc.hcsTopic) calls.push(text(name, 'queue.hcs-topic', svc.hcsTopic));
  return calls;
}

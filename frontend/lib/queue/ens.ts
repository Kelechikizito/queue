// Copied from agents/src/buyer/lookup.ts, agents/src/ens/hederaAddress.ts and agents/src/namer/records.ts
// (Vercel builds only frontend/). Looks a service up by name in ENS on Sepolia: who gets paid, the price, the
// model, where to call it, and the key that must sign its receipts (on the operator's name, one level up).

import { decodeFunctionResult, encodeFunctionData, hexToBytes, namehash, parseAbi, type Address, type Hex, type PublicClient } from 'viem';
import { normalize, toCoinType } from 'viem/ens';

import { USDC_HEDERA } from './chain';
import { parsePrice, type Price } from './price';

/** ENSIP-11 coin type for Hedera testnet (296): 0x80000000 | 296. */
export const HEDERA_TESTNET_COIN_TYPE = toCoinType(296);

export type ServiceInfo = {
  name: string;
  node: Hex;
  payee: Address;
  endpoint: string;
  price: Price;
  priceText: string;
  model: string;
  hcsTopic: string | null;
  operator: string;
  operatorKey: Uint8Array;
  prefersUsdc: boolean | null;
};

const dataAbi = parseAbi(['function data(bytes32 node, string key) view returns (bytes)']);
const universalAbi = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes, address)']);

/** DNS wire format: each label prefixed by its length, then a zero byte. */
export function dnsEncode(name: string): Hex {
  const enc = new TextEncoder();
  const bytes: number[] = [];
  for (const label of name.split('.')) {
    const b = enc.encode(label);
    if (b.length === 0 || b.length > 63) throw new Error(`bad label in ${name}`);
    bytes.push(b.length, ...b);
  }
  bytes.push(0);
  return `0x${bytes.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/** Splits an ERC-7930 v1 list (ENSIP-31). Null if any entry is malformed. */
export function parseErc7930List(value: Hex): { chainType: number; chainRef: bigint; address: Hex }[] | null {
  const b = hexToBytes(value);
  const hex = (x: Uint8Array) => Array.from(x, (n) => n.toString(16).padStart(2, '0')).join('');
  const out: { chainType: number; chainRef: bigint; address: Hex }[] = [];
  let i = 0;
  while (i < b.length) {
    if (i + 6 > b.length || ((b[i] << 8) | b[i + 1]) !== 1) return null;
    const chainType = (b[i + 2] << 8) | b[i + 3];
    const refLen = b[i + 4];
    if (i + 5 + refLen + 1 > b.length) return null;
    const ref = b.subarray(i + 5, i + 5 + refLen);
    const addrLen = b[i + 5 + refLen];
    const start = i + 6 + refLen;
    if (start + addrLen > b.length) return null;
    out.push({ chainType, chainRef: ref.length ? BigInt(`0x${hex(ref)}`) : 0n, address: `0x${hex(b.subarray(start, start + addrLen))}` });
    i = start + addrLen;
  }
  return out;
}

export function listsUsdc(value: Hex | null): boolean | null {
  const entries = value ? parseErc7930List(value) : null;
  if (!entries) return null;
  return entries.some((e) => e.chainType === 0 && e.chainRef === 296n && e.address.toLowerCase() === USDC_HEDERA.toLowerCase());
}

export function ensReaders(client: PublicClient) {
  return {
    text: (name: string, key: string) => client.getEnsText({ name: normalize(name), key }),
    address: (name: string) => client.getEnsAddress({ name: normalize(name), coinType: HEDERA_TESTNET_COIN_TYPE }),
    data: async (name: string, key: string): Promise<Hex | null> => {
      const ur = client.chain?.contracts?.ensUniversalResolver?.address;
      if (!ur) return null;
      try {
        const call = encodeFunctionData({ abi: dataAbi, functionName: 'data', args: [namehash(normalize(name)), key] });
        const [out] = await client.readContract({ address: ur, abi: universalAbi, functionName: 'resolve', args: [dnsEncode(normalize(name)), call] });
        const value = decodeFunctionResult({ abi: dataAbi, functionName: 'data', data: out });
        return value === '0x' ? null : value;
      } catch {
        return null;
      }
    },
  };
}

/** Looks the service up. Throws if anything a payment depends on is missing or malformed. */
export async function lookupService(name: string, client: PublicClient): Promise<ServiceInfo> {
  const read = ensReaders(client);
  name = normalize(name);
  const operator = name.slice(name.indexOf('.') + 1);
  const [payee, endpoint, price, model, hcsTopic, scheme, pk, pref] = await Promise.all([
    read.address(name),
    read.text(name, 'agent-endpoint[x402]'),
    read.text(name, 'queue.price'),
    read.text(name, 'queue.model'),
    read.text(name, 'queue.hcs-topic'),
    read.text(operator, 'queue.pq-scheme'),
    read.text(operator, 'queue.pq-pubkey'),
    read.data(name, 'payment-preference'),
  ]);
  if (!payee) throw new Error(`${name} has no Hedera address: is it a Queue service?`);
  if (!endpoint) throw new Error(`${name} has no x402 endpoint`);
  if (!price) throw new Error(`${name} has no price`);
  if (!model) throw new Error(`${name} has no model`);
  if (scheme !== 'slh-dsa-sha2-128s') throw new Error(`${operator} has no SLH-DSA key (queue.pq-scheme is ${scheme})`);
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) throw new Error(`${operator}'s queue.pq-pubkey is not a 32-byte key`);
  return {
    name,
    node: namehash(name),
    payee,
    endpoint,
    price: parsePrice(price),
    priceText: price,
    model,
    hcsTopic: hcsTopic || null,
    operator,
    operatorKey: hexToBytes(pk as Hex),
    prefersUsdc: listsUsdc(pref),
  };
}

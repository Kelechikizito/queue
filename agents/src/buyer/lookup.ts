// The buyer's first step: look the service up by name in ENS (Sepolia), and nothing else. Everything the buyer
// trusts about a service comes from here: who gets paid, the price, the model, where to call it, and the key that
// must sign its receipts (on the operator's name, one level up).
//
//   llama-3b.alice.queue.eth   addr (Hedera) → the payee      queue.price, queue.model, agent-endpoint[x402], queue.hcs-topic
//   alice.queue.eth            queue.pq-pubkey → the key that signs receipts

import { hexToBytes, namehash, type Address, type Hex, type PublicClient } from 'viem';
import { normalize } from 'viem/ens';

import { resolveHederaAddress } from '../ens/hederaAddress.ts';
import { parsePrice, type Price } from '../provider/price.ts';

export type ServiceInfo = {
  name: string;
  node: Hex;
  /** The service's Hedera address: the only account a channel may pay. */
  payee: Address;
  endpoint: string;
  price: Price;
  priceText: string;
  model: string;
  hcsTopic: string | null;
  operator: string;
  /** The operator's SLH-DSA public key: every receipt must verify against it. */
  operatorKey: Uint8Array;
};

/** Reads ENS text records. A function, so tests can stand in for Sepolia. */
export type TextReader = (name: string, key: string) => Promise<string | null>;
export type AddressReader = (name: string) => Promise<Address | null>;

export function ensReaders(client: PublicClient): { text: TextReader; address: AddressReader } {
  return {
    text: (name, key) => client.getEnsText({ name: normalize(name), key }),
    address: (name) => resolveHederaAddress(client, name),
  };
}

/** Looks the service up. Throws if anything a payment depends on is missing or malformed. */
export async function lookupService(name: string, read: { text: TextReader; address: AddressReader }): Promise<ServiceInfo> {
  name = normalize(name);
  const operator = name.slice(name.indexOf('.') + 1);
  const [payee, endpoint, price, model, hcsTopic, scheme, pk] = await Promise.all([
    read.address(name),
    read.text(name, 'agent-endpoint[x402]'),
    read.text(name, 'queue.price'),
    read.text(name, 'queue.model'),
    read.text(name, 'queue.hcs-topic'),
    read.text(operator, 'queue.pq-scheme'),
    read.text(operator, 'queue.pq-pubkey'),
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
  };
}

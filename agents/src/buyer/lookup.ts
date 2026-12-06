// The buyer's first step: look the service up by name in ENS (Sepolia), and nothing else. Everything the buyer
// trusts about a service comes from here: who gets paid, the price, the model, where to call it, and the key that
// must sign its receipts (on the operator's name, one level up).
//
//   llama-3b.alice.queue.eth   addr (Hedera) → the payee      queue.price, queue.model, agent-endpoint[x402], queue.hcs-topic
//   alice.queue.eth            queue.pq-pubkey → the key that signs receipts

import { decodeFunctionResult, encodeFunctionData, hexToBytes, namehash, parseAbi, type Address, type Hex, type PublicClient } from 'viem';
import { normalize } from 'viem/ens';

import { accountsKey, parseAccounts, proofKey, verifyLinked } from '../ens/consent.ts';
import { resolveHederaAddress } from '../ens/hederaAddress.ts';
import { dnsEncode, parseErc7930List, USDC_HEDERA } from '../namer/records.ts';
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
  /** ENSIP-31: whether the name lists USDC on Hedera testnet, null if it has no (valid) preference record. */
  prefersUsdc?: boolean | null;
  /**
   * ENSIP-28: the operator's name lists the payee as an account it operates, and the account itself confirms it
   * (ERC-1271 on Hedera). Null when not checked (no Hedera client given) or the name lists no accounts.
   */
  linkedAccount?: boolean | null;
};

/** Reads ENS text records. A function, so tests can stand in for Sepolia. */
export type TextReader = (name: string, key: string) => Promise<string | null>;
export type AddressReader = (name: string) => Promise<Address | null>;
/** Reads an ENSIP-24 data record (bytes), null if absent. */
export type DataReader = (name: string, key: string) => Promise<Hex | null>;

const dataAbi = parseAbi(['function data(bytes32 node, string key) view returns (bytes)']);
const universalAbi = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes, address)']);

export function ensReaders(client: PublicClient): { text: TextReader; address: AddressReader; data: DataReader } {
  return {
    text: (name, key) => client.getEnsText({ name: normalize(name), key }),
    address: (name) => resolveHederaAddress(client, name),
    data: async (name, key) => {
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

/** ENSIP-31: does `value` list USDC on Hedera testnet? Null if there's no record, or it doesn't parse. */
export function listsUsdc(value: Hex | null): boolean | null {
  const entries = value ? parseErc7930List(value) : null;
  if (!entries) return null;
  return entries.some((e) => e.chainType === 0 && e.chainRef === 296n && e.address.toLowerCase() === USDC_HEDERA.toLowerCase());
}

/**
 * ENSIP-28 for one payee: is `account` among the operator's listed Hedera accounts, with a proof the account itself
 * confirms? Null if the operator lists no accounts at all; false if it lists others, or the proof fails.
 */
export async function linkedAccount(read: DataReader, hedera: PublicClient, operator: string, account: Address): Promise<boolean | null> {
  const listed = parseAccounts(await read(operator, accountsKey()));
  if (listed.length === 0) return null;
  if (!listed.some((a) => a.toLowerCase() === account.toLowerCase())) return false;
  return verifyLinked(hedera, operator, account, await read(operator, proofKey(account)));
}

/** Looks the service up. Throws if anything a payment depends on is missing or malformed. With a Hedera client it
 *  also checks the operator's ENSIP-28 linked account (`linkedAccount`). */
export async function lookupService(
  name: string,
  read: { text: TextReader; address: AddressReader; data?: DataReader },
  hedera?: PublicClient,
): Promise<ServiceInfo> {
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
    prefersUsdc: read.data ? listsUsdc(await read.data(name, 'payment-preference')) : null,
    linkedAccount: read.data && hedera ? await linkedAccount(read.data, hedera, operator, payee) : null,
  };
}

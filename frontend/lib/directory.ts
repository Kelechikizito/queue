// The directory page's data: every service QueueDirectory (Hedera) has ever listed, which are still live, and each
// one's records in ENS (Sepolia). QueueDirectory says *which* services exist; ENS says what each one *is*.

import { cacheLife } from 'next/cache';
import { hexToString, parseAbi, type Address, type Hex } from 'viem';

import { DIRECTORY, hederaClient, sepoliaClient } from './queue/chain';
import { ensReaders, listsUsdc } from './queue/ens';
import { parsePrice } from './queue/price';

const directoryAbi = parseAbi([
  'function nodeOf(uint256 tokenId) view returns (bytes32)',
  'function isListed(bytes32 serviceNode) view returns (bool)',
  'function serviceOf(bytes32 serviceNode) view returns (uint256 tokenId, address account)',
  'function metadata(uint256 tokenId, string key) view returns (bytes)',
]);

export type Service = {
  tokenId: number;
  name: string;
  node: Hex;
  live: boolean;
  account: Address | null;
  operator: string;
  model: string | null;
  price: string | null;
  /** USDC units per call or per 1,000 tokens, for sorting; null if the price doesn't parse. */
  priceUnits: number | null;
  pricePer: 'call' | '1k tokens' | null;
  endpoint: string | null;
  context: string | null;
  hcsTopic: string | null;
  pqKey: string | null;
  prefersUsdc: boolean | null;
};

/** Token ids are minted 1, 2, 3, … and `nodeOf` keeps the node after delisting, so the first zero ends the list. */
const MAX_TOKENS = 200;

export async function listServices(): Promise<Service[]> {
  'use cache';
  cacheLife('minutes');

  const hedera = hederaClient();
  const ens = ensReaders(sepoliaClient());
  const out: Service[] = [];

  for (let id = 1; id <= MAX_TOKENS; id++) {
    const node = await hedera.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'nodeOf', args: [BigInt(id)] });
    if (/^0x0+$/.test(node)) break;
    const [nameBytes, [, account]] = await Promise.all([
      hedera.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'metadata', args: [BigInt(id), 'endpoint[ens]'] }),
      hedera.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'serviceOf', args: [node] }),
    ]);
    const name = hexToString(nameBytes);
    const live = !/^0x0+$/.test(account);
    const operator = name.slice(name.indexOf('.') + 1);
    const text = (n: string, k: string) => ens.text(n, k).catch(() => null);
    const [model, price, endpoint, context, hcsTopic, pqKey, pref] = live
      ? await Promise.all([
          text(name, 'queue.model'),
          text(name, 'queue.price'),
          text(name, 'agent-endpoint[x402]'),
          text(name, 'agent-context'),
          text(name, 'queue.hcs-topic'),
          text(operator, 'queue.pq-pubkey'),
          ens.data(name, 'payment-preference'),
        ])
      : [null, null, null, null, null, null, null];
    let priceUnits: number | null = null;
    let pricePer: Service['pricePer'] = null;
    try {
      if (price) ({ units: priceUnits, per: pricePer } = ((p) => ({ units: Number(p.units), per: p.per }))(parsePrice(price)));
    } catch {}
    out.push({
      tokenId: id,
      name,
      node,
      live,
      account: live ? account : null,
      operator,
      model,
      price,
      priceUnits,
      pricePer,
      endpoint,
      context,
      hcsTopic,
      pqKey,
      prefersUsdc: listsUsdc(pref),
    });
  }
  return out;
}

export type Operator = {
  /** The parent name, like alice.queue.eth. */
  name: string;
  /** Its ENS `description` record. */
  description: string | null;
  /** The Hedera account its name pays (its quantum-safe AgentAccount). */
  account: Address | null;
  /** Every service listed under it, live or delisted. */
  services: Service[];
};

/** The directory grouped by parent: each operator, its ENS description, and the services it sells. */
export async function listOperators(): Promise<Operator[]> {
  'use cache';
  cacheLife('minutes');

  const services = await listServices();
  const ens = ensReaders(sepoliaClient());
  const names = [...new Set(services.map((s) => s.operator))];
  return Promise.all(
    names.map(async (name) => {
      const [description, account] = await Promise.all([
        ens.text(name, 'description').catch(() => null),
        ens.address(name).catch(() => null),
      ]);
      return { name, description, account, services: services.filter((s) => s.operator === name) };
    }),
  );
}

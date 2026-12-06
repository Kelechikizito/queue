// The directory page's data: every service QueueDirectory (Hedera) has ever listed, which are still live, and each
// one's records in ENS (Sepolia). QueueDirectory says *which* services exist; ENS says what each one *is*.

import { cacheLife } from 'next/cache';
import { hexToString, parseAbi, type Address, type Hex } from 'viem';

import { DIRECTORY, hederaClient, sepoliaClient } from './queue/chain';
import { linkedAccount } from './queue/consent';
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
const BATCH = 10;

export async function listServices(): Promise<Service[]> {
  'use cache';
  cacheLife('minutes');

  const hedera = hederaClient();
  const ens = ensReaders(sepoliaClient());

  // Token ids are 1, 2, 3, …; read them 10 at a time until the first empty one.
  const nodes: Hex[] = [];
  for (let start = 1; start <= MAX_TOKENS && nodes.length === start - 1; start += BATCH) {
    const ids = Array.from({ length: BATCH }, (_, i) => start + i);
    const batch = await Promise.all(
      ids.map((id) => hedera.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'nodeOf', args: [BigInt(id)] })),
    );
    for (const node of batch) {
      if (/^0x0+$/.test(node)) break;
      nodes.push(node);
    }
  }

  return Promise.all(nodes.map((node, i) => readService(hedera, ens, i + 1, node)));
}

async function readService(
  hedera: ReturnType<typeof hederaClient>,
  ens: ReturnType<typeof ensReaders>,
  id: number,
  node: Hex,
): Promise<Service> {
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
  return {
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
  };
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
  /** ENSIP-28: the name lists `account` and the account itself confirms it (null: no accounts listed). */
  linked: boolean | null;
};

/** The directory grouped by parent: each operator, its ENS description, and the services it sells. */
export async function listOperators(): Promise<Operator[]> {
  'use cache';
  cacheLife('minutes');

  const services = await listServices();
  const ens = ensReaders(sepoliaClient());
  const hedera = hederaClient();
  const names = [...new Set(services.map((s) => s.operator))];
  return Promise.all(
    names.map(async (name) => {
      const [description, account] = await Promise.all([
        ens.text(name, 'description').catch(() => null),
        ens.address(name).catch(() => null),
      ]);
      const linked = account ? await linkedAccount(ens.data, hedera, name, account).catch(() => null) : null;
      return { name, description, account, linked, services: services.filter((s) => s.operator === name) };
    }),
  );
}

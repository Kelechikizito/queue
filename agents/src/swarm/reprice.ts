// Carries out pricing.ts's decisions: writes the new price to ENS with the agent's record key, waits for it to be
// mined, and only then charges it (buyers check the 402's price against ENS, so the order matters). Each change
// is also one line on the service's HCS topic, next to its sales.

import { createWalletClient, http, parseAbi, type Address, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

import { PARENT, REGISTRAR } from '../namer/config.ts';
import { dnsEncode, resolverAbi } from '../namer/records.ts';
import type { Price } from '../provider/price.ts';
import { asPrice, decide, priceText, type Demand } from './pricing.ts';

/** Writes `queue.price`; resolves with the transaction once it is mined. */
export type PriceWriter = (text: string) => Promise<Hex>;

const registrarAbi = parseAbi([
  'struct Operator { address registry; address resolver; }',
  'function operatorOf(string label) view returns (Operator)',
]);

/** The record key may write only these (QueueRegistrar's grants); anything else would revert. */
export const RECORD_KEY_TEXTS = ['queue.price', 'agent-context', 'agent-endpoint[x402]'] as const;

/** Writes one text record of `<service>.<operator>.queue.eth`, signed by the operator's record key on Sepolia. */
export async function ensTextWriter(
  client: PublicClient,
  rpc: string,
  recordKey: Hex,
  operator: string,
  service: string,
  key: (typeof RECORD_KEY_TEXTS)[number],
): Promise<PriceWriter> {
  const { resolver } = await client.readContract({ address: REGISTRAR, abi: registrarAbi, functionName: 'operatorOf', args: [operator] });
  if (resolver === '0x0000000000000000000000000000000000000000') throw new Error(`${operator} isn't registered in QueueRegistrar`);
  const wallet = createWalletClient({ account: privateKeyToAccount(recordKey), chain: sepolia, transport: http(rpc) });
  const name = dnsEncode(`${service}.${operator}.${PARENT}`);
  return async (value) => {
    const hash = await wallet.writeContract({ address: resolver as Address, abi: resolverAbi, functionName: 'setText', args: [name, key, value] });
    const r = await client.waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error(`setText reverted: ${hash}`);
    return hash;
  };
}

/** The `queue.price` writer the repricer uses. */
export const ensPriceWriter = (client: PublicClient, rpc: string, recordKey: Hex, operator: string, service: string) =>
  ensTextWriter(client, rpc, recordKey, operator, service, 'queue.price');

export class Repricer {
  private changedAt: number;
  private busy = false;
  private readonly service: { name: string; price: Price; priceText: string };
  private readonly demand: () => Demand;
  private readonly write: PriceWriter;
  private readonly post: (line: string) => void;
  private readonly log: (line: string) => void;

  constructor(
    service: { name: string; price: Price; priceText: string },
    demand: () => Demand,
    write: PriceWriter,
    post: (line: string) => void,
    opts: { changedAt?: number; log?: (line: string) => void } = {},
  ) {
    this.service = service;
    this.demand = demand;
    this.write = write;
    this.post = post;
    this.changedAt = opts.changedAt ?? 0;
    this.log = opts.log ?? console.log;
  }

  /** Re-prices if the rule says so. One change at a time; a failed write leaves the price as it was. */
  async check(now = Date.now()): Promise<bigint | null> {
    if (this.busy) return null;
    const d = decide(this.service.price, this.demand(), now, this.changedAt);
    if (!d) return null;
    this.busy = true;
    const from = this.service.priceText;
    const to = priceText(d.to);
    try {
      this.log(`re-pricing ${this.service.name}: ${from} → ${to} (${d.reason}), writing ENS…`);
      const tx = await this.write(to);
      this.service.price = asPrice(d.to);
      this.service.priceText = to;
      this.changedAt = now;
      this.log(`  now ${to} (ENS ${tx})`);
      this.post(JSON.stringify({ v: 1, service: this.service.name, reprice: { from, to, reason: d.reason, ens: tx } }));
      return d.to;
    } catch (err) {
      this.log(`  re-price failed, still ${from}: ${(err as Error).message.split('\n')[0]}`);
      return null;
    } finally {
      this.busy = false;
    }
  }
}

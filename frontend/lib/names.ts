// The home page's name check: is <label>.queue.eth free, and if not, who has it and what do they sell.
// QueueRegistrar on Sepolia says whether a label is taken (agents/src/namer/namer.ts asks it the same way);
// ENS says which Hedera account the name pays; the directory says which services it lists.

import { parseAbi, zeroAddress, type Address } from 'viem';

import { listServices, type Service } from './directory';
import { REGISTRAR, sepoliaClient } from './queue/chain';
import { ensReaders } from './queue/ens';

const registrarAbi = parseAbi([
  'struct Operator { address registry; address resolver; }',
  'function operatorOf(string label) view returns (Operator)',
]);

/** One DNS label, lowercase: letters, digits and inner hyphens, 1–63 characters. Same rule as the Namer's. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function isLabel(label: string): boolean {
  return LABEL.test(label);
}

export type NameCheck =
  | { label: string; name: string; free: true }
  | { label: string; name: string; free: false; account: Address | null; description: string | null; services: Service[] };

export async function checkName(label: string): Promise<NameCheck> {
  const name = `${label}.queue.eth`;
  const client = sepoliaClient();
  const op = await client.readContract({ address: REGISTRAR, abi: registrarAbi, functionName: 'operatorOf', args: [label] });
  if (op.registry === zeroAddress) return { label, name, free: true };

  const ens = ensReaders(client);
  const [account, description, all] = await Promise.all([
    ens.address(name).catch(() => null),
    ens.text(name, 'description').catch(() => null),
    listServices().catch(() => [] as Service[]),
  ]);
  return { label, name, free: false, account, description, services: all.filter((s) => s.operator === name && s.live) };
}

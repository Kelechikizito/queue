// What the guardian page reads from an agent's account (checkpoints 15–16): its passkey, policy, whether it is
// frozen, and the calls it is holding for a human. The accounts live today predate these functions; they arrive
// with the redeploy at checkpoint 22, and until then `readAgent` reports `ready: false`.

import { decodeAbiParameters, decodeEventLog, formatUnits, parseAbi, parseAbiItem, toEventSelector, type Address, type Hex } from 'viem';

import { ESCROW, FACTORY, hederaClient, MIRROR, USDC_HEDERA } from './queue/chain';

export const accountAbi = parseAbi([
  'struct Policy { uint64 maxChannel; uint64 dailyLimit; uint64 maxApproval; }',
  'struct Guardian { bytes32 x; bytes32 y; }',
  'struct Pending { bytes32 callHash; uint64 expiresAt; }',
  'struct WebAuthnAuth { bytes32 r; bytes32 s; uint256 challengeIndex; uint256 typeIndex; bytes authenticatorData; string clientDataJSON; }',
  'function getPolicy() view returns (Policy)',
  'function getGuardian() view returns (Guardian)',
  'function getGuardianNonce() view returns (uint256)',
  'function isFrozen() view returns (bool)',
  'function remainingToday() view returns (uint256)',
  'function isPending(uint256 id) view returns (bool)',
  'function pendingOf(uint256 id) view returns (Pending)',
  'function passkeyChallenge(bytes32 op, bytes32 subject) view returns (bytes32)',
  'function callHashOf(address target, uint256 value, bytes data) view returns (bytes32)',
  'function OP_APPROVE() view returns (bytes32)',
  'function OP_REJECT() view returns (bytes32)',
  'function OP_FREEZE() view returns (bytes32)',
  'function OP_TIGHTEN() view returns (bytes32)',
  'function approve(uint256 id, address target, uint256 value, bytes data, WebAuthnAuth auth) returns (bytes)',
  'function reject(uint256 id, WebAuthnAuth auth)',
  'function freeze(WebAuthnAuth auth)',
  'function tighten(Policy policy, WebAuthnAuth auth)',
  'event ActionHeld(uint256 indexed id, address indexed target, uint256 value, bytes data, uint8 reason, uint256 expiresAt)',
]);

export const HOLD_REASONS = [
  'within policy',
  'a call the policy does not know',
  'it sends HBAR',
  'the channel is over the cap',
  'it is over the daily limit',
  'the approval is over the cap',
  'it loosens the policy',
  'the agent is frozen',
  'it changes the passkey',
] as const;

export type Held = {
  id: string;
  target: Address;
  value: string;
  data: Hex;
  reason: string;
  expiresAt: number;
  /** What the passkey's approval or rejection is bound to. */
  callHash: Hex;
  /** In plain words, when we can tell. */
  what: string;
};

export type AgentState =
  | { ready: false; account: Address }
  | {
      ready: true;
      account: Address;
      guardian: { x: Hex; y: Hex } | null;
      frozen: boolean;
      /** USDC units, as text. */
      policy: { maxChannel: string; dailyLimit: string; maxApproval: string };
      remainingToday: string;
      held: Held[];
    };

const usdc = (units: bigint) => `${formatUnits(units, 6)} USDC`;

/** "open a 50 USDC channel", "send 3 USDC to 0x…": what a held call does, as far as we can read it. */
export function describeCall(target: Address, value: bigint, data: Hex): string {
  if (value > 0n) return `send ${formatUnits(value, 18)} HBAR to ${target}`;
  const sel = data.slice(0, 10);
  const args = `0x${data.slice(10)}` as Hex;
  try {
    if (target.toLowerCase() === USDC_HEDERA.toLowerCase()) {
      if (sel === '0xa9059cbb') {
        const [to, amount] = decodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], args);
        return `send ${usdc(amount)} to ${to}`;
      }
      if (sel === '0x095ea7b3') {
        const [spender, amount] = decodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], args);
        return `let ${spender} spend up to ${usdc(amount)}`;
      }
    }
    if (target.toLowerCase() === ESCROW.toLowerCase()) {
      return `a ChannelEscrow call (${sel}): opening or settling a payment channel`;
    }
  } catch {}
  return `call ${target} (function ${sel})`;
}

/** The account's held calls, from its `ActionHeld` logs on the mirror node, still pending on-chain. */
async function heldCalls(account: Address): Promise<Held[]> {
  const topic0 = toEventSelector(parseAbiItem('event ActionHeld(uint256 indexed id, address indexed target, uint256 value, bytes data, uint8 reason, uint256 expiresAt)'));
  const res = await fetch(`${MIRROR}/api/v1/contracts/${account}/results/logs?order=desc&limit=100`);
  if (!res.ok) return [];
  const { logs } = (await res.json()) as { logs: { topics: Hex[]; data: Hex }[] };
  const client = hederaClient();
  const out: Held[] = [];
  for (const log of logs.filter((l) => l.topics[0] === topic0)) {
    const ev = decodeEventLog({ abi: accountAbi, eventName: 'ActionHeld', topics: log.topics as [Hex, ...Hex[]], data: log.data });
    const { id, target, value, data, reason, expiresAt } = ev.args;
    const pending = await client.readContract({ address: account, abi: accountAbi, functionName: 'pendingOf', args: [id] }).catch(() => null);
    if (!pending || /^0x0+$/.test(pending.callHash) || Number(pending.expiresAt) * 1000 <= Date.now()) continue;
    out.push({
      id: id.toString(),
      target,
      value: value.toString(),
      data,
      reason: HOLD_REASONS[reason] ?? `reason ${reason}`,
      expiresAt: Number(expiresAt),
      callHash: pending.callHash,
      what: describeCall(target, value, data),
    });
  }
  return out;
}

export async function readAgent(account: Address): Promise<AgentState> {
  const client = hederaClient();
  const read = <T,>(functionName: string) =>
    client.readContract({ address: account, abi: accountAbi, functionName: functionName as never }) as Promise<T>;
  let guardian: { x: Hex; y: Hex };
  try {
    guardian = await read('getGuardian');
  } catch {
    return { ready: false, account };
  }
  const [frozen, policy, remaining, held] = await Promise.all([
    read<boolean>('isFrozen'),
    read<{ maxChannel: bigint; dailyLimit: bigint; maxApproval: bigint }>('getPolicy'),
    read<bigint>('remainingToday'),
    heldCalls(account),
  ]);
  const none = /^0x0+$/.test(guardian.x) && /^0x0+$/.test(guardian.y);
  return {
    ready: true,
    account,
    guardian: none ? null : guardian,
    frozen,
    policy: { maxChannel: policy.maxChannel.toString(), dailyLimit: policy.dailyLimit.toString(), maxApproval: policy.maxApproval.toString() },
    remainingToday: remaining.toString(),
    held,
  };
}

/** Whether our factory made `account`: its `OperatorCreated` logs name every account it made. */
export async function madeByFactory(account: Address): Promise<boolean> {
  const topic0 = toEventSelector(
    parseAbiItem('event OperatorCreated(address indexed operator, address indexed account, uint256 indexed agentId, bytes pk, uint256 bond, string agentURI)'),
  );
  let next: string | null = `/api/v1/contracts/${FACTORY}/results/logs?order=asc&limit=100`;
  while (next) {
    const res = await fetch(`${MIRROR}${next}`);
    if (!res.ok) return false;
    const page = (await res.json()) as { logs: { topics: Hex[] }[]; links: { next: string | null } };
    for (const l of page.logs) {
      if (l.topics[0] === topic0 && `0x${l.topics[2].slice(26)}`.toLowerCase() === account.toLowerCase()) return true;
    }
    next = page.links.next;
  }
  return false;
}

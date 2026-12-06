// The consent relay (checkpoint 22b): a new agent's SLH-DSA consent is 7.9 KB and is checked on Hedera in two steps
// (about 2.3 HBAR). The browser signs; this sends the steps from the guardian-relay wallet, so the person creating
// the agent needs no HBAR for it. Ported from agents/src/relayer/relay.ts `proveInSteps`.
//
// What keeps it from being drained: it only proves a consent for an agent that doesn't exist yet, whose name is
// free, whose owner is the caller, with a signature that already verifies here; a few per visitor per hour and a
// cap per day; and it stops above a floor of HBAR kept for passkey approvals and freezes.

import 'server-only';

import { createWalletClient, decodeEventLog, http, toHex, type Address, type Hash, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { HEDERA_RPC, hederaClient, hederaTestnet } from '../queue/chain';
import { VERIFIER, verifierAbi } from './agent';
import { planSteps } from './stepPlan';

export const PER_VISITOR_PER_HOUR = 2;
export const PER_DAY = 6;
/** Keep 5 HBAR for the guardian page: each approval or freeze costs about 3. */
const FLOOR_WEI = 5n * 10n ** 18n;

const visits = new Map<string, number[]>();
let day = '';
let today = 0;

/** Why this visitor can't have a consent sent now, or null. Counts it if it may go ahead. */
export function admit(visitor: string, now = Date.now()): string | null {
  const d = new Date(now).toISOString().slice(0, 10);
  if (d !== day) {
    day = d;
    today = 0;
  }
  if (today >= PER_DAY) return `Queue has paid for ${PER_DAY} new agents' consents today, its daily limit. Come back tomorrow, or use make consent.`;
  const recent = (visits.get(visitor) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PER_VISITOR_PER_HOUR) return `You've created ${PER_VISITOR_PER_HOUR} agents this hour, the limit per visitor. Try again later.`;
  recent.push(now);
  visits.set(visitor, recent);
  today++;
  return null;
}

/** Whether the relay still has HBAR to spare above the guardian page's floor. */
export async function relayHasRoom(relay: Address): Promise<boolean> {
  return (await hederaClient().getBalance({ address: relay })) > FLOOR_WEI;
}

/** Sends `start`, then `resume` as many times as the plan says, until the verifier has checked the signature. */
export async function proveInSteps(key: Hex, pk: Uint8Array, message: Uint8Array, ctx: Uint8Array, sig: Uint8Array): Promise<Hash[]> {
  const publicClient = hederaClient();
  const done = await publicClient.readContract({ address: VERIFIER, abi: verifierAbi, functionName: 'isVerified', args: [toHex(pk), toHex(ctx), toHex(message)] });
  if (done) return [];

  const relay = privateKeyToAccount(key);
  const wallet = createWalletClient({ account: relay, chain: hederaTestnet, transport: http(HEDERA_RPC) });
  const plan = planSteps(pk, message, ctx, sig);
  const steps: Hash[] = [];
  let jobId: Hex | undefined;
  for (const [i, step] of plan.steps.entries()) {
    const call =
      i === 0
        ? ({ functionName: 'start', args: [toHex(pk), toHex(message), toHex(ctx), toHex(step.bytes), step.layers] } as const)
        : ({ functionName: 'resume', args: [jobId!, toHex(pk), toHex(step.bytes), step.layers] } as const);
    // 1.25x the estimate: Hedera charges for at least 80% of the limit, so this costs about what the step uses.
    const estimate = await publicClient.estimateContractGas({ address: VERIFIER, abi: verifierAbi, account: relay, ...call } as never);
    const hash = await wallet.writeContract({ address: VERIFIER, abi: verifierAbi, gas: (estimate * 5n) / 4n, ...call } as never);
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (receipt.status !== 'success') throw new Error(`step ${i + 1} reverted: ${hash}`);
    const events = receipt.logs
      .filter((l) => l.address.toLowerCase() === VERIFIER.toLowerCase())
      .map((l) => decodeEventLog({ abi: verifierAbi, data: l.data, topics: l.topics }));
    jobId ??= events.map((e) => (e.args as { jobId?: Hex }).jobId).find(Boolean);
    if (events.some((e) => e.eventName === 'Rejected')) throw new Error(`the verifier rejected the signature at step ${i + 1}: ${hash}`);
    steps.push(hash);
  }
  return steps;
}

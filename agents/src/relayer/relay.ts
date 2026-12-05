// The relayer: carries a call the agent signed to its AgentAccount on Hedera.
//   1. build the message for (chain, account, nonce, call) and sign it with the agent's SLH-DSA key
//   2. plan the signature into steps under Hedera's SHA-256 cap
//   3. SlhDsaStepVerifier.start, then resume until Verified
//   4. AgentAccount.execute
// The relayer's own key only pays gas. Everything it sends was signed by the PQ key.

import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  parseAbi,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';

import { CTX_EXECUTE, executeMessage } from '../account/message.ts';
import type { AgentKeys } from '../keys.ts';
import { sign } from '../pq/slhDsa.ts';
import { planSteps } from '../pq/stepPlan.ts';

export const VERIFIER: Address = '0xE61137F388DB84725338cD4376849893C1868cfE';
export const USDC: Address = '0x0000000000000000000000000000000000068cDa';

export const verifierAbi = parseAbi([
  'function start(bytes pk, bytes message, bytes ctx, bytes head, uint8 layers) returns (bytes32, uint8)',
  'function resume(bytes32 jobId, bytes pk, bytes chunk, uint8 layers) returns (uint8)',
  'function isVerified(bytes pk, bytes ctx, bytes message) view returns (bool)',
  'event Stepped(bytes32 indexed jobId, uint8 nextLayer)',
  'event Verified(bytes32 indexed messageKey, bytes32 indexed jobId)',
  'event Rejected(bytes32 indexed messageKey, bytes32 indexed jobId)',
]);

export const accountAbi = parseAbi([
  'function execute(address target, uint256 value, bytes data, uint256 nonce) returns (bytes)',
  'function getNonce() view returns (uint256)',
  'function publicKey() view returns (bytes)',
  'function messageOf(uint256 nonce, address target, uint256 value, bytes data) view returns (bytes32)',
  'error AgentAccount__WrongNonce(uint256 expected, uint256 given)',
  'error AgentAccount__NotSigned(bytes32 message)',
  'error AgentAccount__CallFailed(bytes reason)',
]);

export type Call = { target: Address; value: bigint; data: Hex };
export type Relayed = { steps: Hash[]; execute: Hash; nonce: bigint };

export function hederaClients(relayerKey: Hex, rpcUrl = process.env.HEDERA_RPC_URL ?? 'https://testnet.hashio.io/api') {
  const transport = http(rpcUrl, { timeout: 120_000 });
  const publicClient = createPublicClient({ chain: hederaTestnet, transport }) as PublicClient;
  const wallet = createWalletClient({ chain: hederaTestnet, transport, account: privateKeyToAccount(relayerKey) });
  return { publicClient, wallet };
}

/** Signs `call` with the agent's PQ key and carries it to `account`. Logs each step. */
export async function relay(
  publicClient: PublicClient,
  wallet: WalletClient,
  agent: AgentKeys,
  account: Address,
  call: Call,
  log: (line: string) => void = console.log,
): Promise<Relayed> {
  const pk = toHex(agent.publicKey);
  const onChainPk = await publicClient.readContract({ address: account, abi: accountAbi, functionName: 'publicKey' });
  if (onChainPk.toLowerCase() !== pk.toLowerCase()) throw new Error('this agent key does not own that account');

  const nonce = await publicClient.readContract({ address: account, abi: accountAbi, functionName: 'getNonce' });
  const message = executeMessage({ chainId: BigInt(hederaTestnet.id), account, nonce, ...call });
  // On Hedera a contract has two addresses (its EVM address and the long-zero 0x…<account id> form), and
  // `address(this)` is the EVM one. Checking against the contract's own `messageOf` catches the wrong one.
  const onChain = await publicClient.readContract({
    address: account,
    abi: accountAbi,
    functionName: 'messageOf',
    args: [nonce, call.target, call.value, call.data],
  });
  if (onChain !== toHex(message)) throw new Error(`message mismatch: use the account's EVM address, not ${account}`);
  const t = performance.now();
  const sig = sign(message, agent.secretKey, CTX_EXECUTE);
  log(`signed nonce ${nonce} in ${(performance.now() - t).toFixed(0)} ms`);
  const steps = await proveInSteps(publicClient, wallet, agent.publicKey, message, CTX_EXECUTE, sig, log);

  const execute = await send(publicClient, wallet, account, accountAbi, 'execute', [call.target, call.value, call.data, nonce]);
  const receipt = await publicClient.waitForTransactionReceipt({ hash: execute, timeout: 120_000 });
  if (receipt.status !== 'success') throw new Error(`execute reverted: ${execute}`);
  log(`execute: ${execute} (gas ${receipt.gasUsed})`);
  return { steps, execute, nonce };
}

/**
 * Checks `sig` (by `pk`, over `message`, under `ctx`) on SlhDsaStepVerifier in as many transactions as Hedera's
 * SHA-256 cap needs, until `isVerified` is true. Anyone may send the steps: the relayer pays the gas.
 * Skips everything if the verifier already has the answer.
 */
export async function proveInSteps(
  publicClient: PublicClient,
  wallet: WalletClient,
  pk: Uint8Array,
  message: Uint8Array,
  ctx: Uint8Array,
  sig: Uint8Array,
  log: (line: string) => void = console.log,
): Promise<Hash[]> {
  const done = await publicClient.readContract({ address: VERIFIER, abi: verifierAbi, functionName: 'isVerified', args: [toHex(pk), toHex(ctx), toHex(message)] });
  if (done) {
    log('signature already verified on-chain');
    return [];
  }
  const plan = planSteps(pk, message, ctx, sig);
  log(`${plan.steps.length} steps: ${plan.steps.map((s) => `${s.layers} layers/${s.blocks} blocks`).join(', ')}`);

  const steps: Hash[] = [];
  let jobId: Hex | undefined;
  for (const [i, step] of plan.steps.entries()) {
    const hash =
      i === 0
        ? await send(publicClient, wallet, VERIFIER, verifierAbi, 'start', [toHex(pk), toHex(message), toHex(ctx), toHex(step.bytes), step.layers])
        : await send(publicClient, wallet, VERIFIER, verifierAbi, 'resume', [jobId!, toHex(pk), toHex(step.bytes), step.layers]);
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== 'success') throw new Error(`step ${i + 1} reverted: ${hash}`);
    const events = receipt.logs
      .filter((l) => l.address.toLowerCase() === VERIFIER.toLowerCase())
      .map((l) => decodeEventLog({ abi: verifierAbi, data: l.data, topics: l.topics }));
    jobId ??= events.map((e) => (e.args as { jobId: Hex }).jobId).find(Boolean);
    if (events.some((e) => e.eventName === 'Rejected')) throw new Error(`signature rejected at step ${i + 1}: ${hash}`);
    steps.push(hash);
    log(`step ${i + 1}/${plan.steps.length}: ${hash} (gas ${receipt.gasUsed})${events.some((e) => e.eventName === 'Verified') ? ' → Verified' : ''}`);
  }
  return steps;
}

/** Simulates first (so a revert shows its reason), then sends with 1.5x the estimated gas. */
async function send(
  publicClient: PublicClient,
  wallet: WalletClient,
  address: Address,
  abi: typeof verifierAbi | typeof accountAbi,
  functionName: string,
  args: readonly unknown[],
): Promise<Hash> {
  const from = wallet.account!;
  const gas = await publicClient.estimateContractGas({ address, abi, functionName, args, account: from } as never);
  return wallet.writeContract({ address, abi, functionName, args, account: from, chain: hederaTestnet, gas: (gas * 3n) / 2n } as never);
}

const toHex = (b: Uint8Array): Hex => `0x${Buffer.from(b).toString('hex')}`;

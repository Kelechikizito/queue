// The Namer: mirrors Hedera into ENS. For every OperatorCreated on the AgentFactory, and every later
// URIUpdated in ERC-8004 by an account the factory made (one that holds a bond), it
//   1. reads the operator's registration file from the agentURI in the event (a data: URI, on-chain)
//   2. registers <label>.queue.eth on Sepolia through QueueRegistrar, with its first records
//   3. for each service: lists it in QueueDirectory on Hedera (mints its ERC-721T token), then registers
//      <service>.<label>.queue.eth with its records, including the ENSIP-25 link to that token
//
// Every step checks the chain first and skips what is already done, so a crash or rerun is safe. A step that fails
// is retried on later polls (retry.ts), waiting longer each time, so a passing error can't leave an agent half named.
// An update can add services; it never renames the operator or removes a service.
//
// For every Slashed on the BondManager (a spot check caught the account lying, checkpoint 17) it prunes: each of
// the account's services is delisted from QueueDirectory and its <service>.<label>.queue.eth name removed. A
// slashed account has no bond, so its later updates are ignored and it can't come back by itself.
// Its key (agents/.keys/namer.json) pays gas on both chains and can only name, list and prune.
//
//   cd agents && SEPOLIA_RPC_URL=… node src/namer/namer.ts [--once]

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  namehash,
  parseAbi,
  parseAbiItem,
  toBytes,
  zeroAddress,
  type Abi,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet, sepolia } from 'viem/chains';

import { loadNamerKey } from '../keys.ts';
import { accountConsents, consentDigest, consentRecords } from '../ens/consent.ts';
import { resolveHederaAddress } from '../ens/hederaAddress.ts';
import { BOND_MANAGER, DIRECTORY, FACTORY, FACTORY_DEPLOY_BLOCK, IDENTITY_REGISTRY, LOG_CHUNK, PARENT, REGISTRAR } from './config.ts';
import { operatorRecords, serviceRecords } from './records.ts';
import { parseAgentUri } from './registration.ts';
import { due, keyOf, parseFailed, recordFailure, succeeded, type Failed } from './retry.ts';

const operatorCreated = parseAbiItem(
  'event OperatorCreated(address indexed operator, address indexed account, uint256 indexed agentId, bytes pk, uint256 bond, string agentURI)',
);

/** ERC-8004: the owner of an agent entry changed its registration file. */
const uriUpdated = parseAbiItem('event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy)');

/** BondManager: a spot check proved a lie and took the account's bond. */
const slashed = parseAbiItem(
  'event Slashed(address indexed account, bytes32 indexed receiptDigest, bytes32 claimedOutputHash, bytes32 checkedOutputHash, uint256 amount, address buyer, uint256 toBuyer)',
);

const identityAbi = parseAbi([
  'function ownerOf(uint256 agentId) view returns (address)',
  'function tokenURI(uint256 agentId) view returns (string)',
]);
const bondAbi = parseAbi(['function bondOf(address account) view returns (uint256)']);
const accountAbi = parseAbi(['function publicKey() view returns (bytes)', 'function I_AGENT_ID() view returns (uint256)']);

const directoryAbi = parseAbi([
  'function list(string ensName, address account, string context, string x402Endpoint) returns (uint256)',
  'function serviceOf(bytes32 serviceNode) view returns (uint256 tokenId, address account)',
  'function delist(bytes32 serviceNode)',
  'error QueueDirectory__NotNamer()',
  'error QueueDirectory__AlreadyListed(bytes32 serviceNode, uint256 tokenId)',
]);

const registrarAbi = parseAbi([
  'struct Operator { address registry; address resolver; }',
  'function registerOperator(string label, address owner, address recordKey, bytes[] records) returns (address, address)',
  'function registerService(string operatorLabel, string serviceLabel, bytes[] records)',
  'function pruneService(string operatorLabel, string serviceLabel)',
  'function operatorOf(string label) view returns (Operator)',
  'error QueueRegistrar__NotNamer()',
  'error QueueRegistrar__OperatorExists(string label)',
  'error QueueRegistrar__UnknownOperator(string label)',
  'error QueueRegistrar__NotARecordSetter(bytes4 selector)',
  'error QueueRegistrar__ParentExpired()',
]);

const registryAbi = parseAbi(['function getOwner(uint256 anyId) view returns (address)']);

type Chain = { client: PublicClient; wallet: WalletClient };

const STATE = new URL('../../.keys/namer-state.json', import.meta.url);
const POLL_MS = 15_000;

function chains(): { hedera: Chain; sepolia: Chain } {
  const rpc = process.env.SEPOLIA_RPC_URL;
  if (!rpc) throw new Error('set SEPOLIA_RPC_URL (e.g. set -a; source ../.env; set +a)');
  const account = privateKeyToAccount(loadNamerKey());
  const h = http(process.env.HEDERA_RPC_URL ?? 'https://testnet.hashio.io/api', { timeout: 120_000 });
  const s = http(rpc, { timeout: 120_000 });
  return {
    hedera: {
      client: createPublicClient({ chain: hederaTestnet, transport: h }) as PublicClient,
      wallet: createWalletClient({ chain: hederaTestnet, transport: h, account }),
    },
    sepolia: {
      client: createPublicClient({ chain: sepolia, transport: s }) as PublicClient,
      wallet: createWalletClient({ chain: sepolia, transport: s, account }),
    },
  };
}

/** Ethereum's per-transaction gas cap (EIP-7825) is 16,777,216; stay under it. */
const MAX_GAS = 16_000_000n;

/** Simulates first (a revert shows its reason), then sends with the node's own estimate +50% (capped) and waits.
 *  The node's estimate, not Foundry's: Sepolia prices new state far higher than Foundry does. */
async function send(c: Chain, address: Address, abi: Abi, functionName: string, args: readonly unknown[]): Promise<Hash> {
  const account = c.wallet.account!;
  await c.client.simulateContract({ address, abi, functionName, args, account } as never);
  const gas = await c.client.estimateContractGas({ address, abi, functionName, args, account } as never);
  const hash = await c.wallet.writeContract({ address, abi, functionName, args, account, chain: c.wallet.chain, gas: min((gas * 3n) / 2n, MAX_GAS) } as never);
  const receipt = await c.client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`${functionName} reverted: ${hash}`);
  return hash;
}

const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);

type Created = { event: 'OperatorCreated' | 'URIUpdated'; account: Address; agentId: bigint; pk: Hex; agentURI: string; tx: Hash };

/** Names one operator and its services. Idempotent: each step is skipped if the chain shows it done. */
export async function handle(h: Chain, s: Chain, e: Created, log = console.log): Promise<void> {
  const reg = parseAgentUri(e.agentURI);
  const { label, ensOwner, recordKey, services } = reg.queue;
  const operatorName = `${label}.${PARENT}`;
  log(`${e.event} ${e.tx}: ${operatorName} → account ${e.account}, ERC-8004 #${e.agentId}`);
  // A slashed account lost its bond: replaying its old events must not list it again.
  if ((await h.client.readContract({ address: BOND_MANAGER, abi: bondAbi, functionName: 'bondOf', args: [e.account] })) === 0n) {
    log('  no bond (slashed): skipped');
    return;
  }

  const op = (await s.client.readContract({ address: REGISTRAR, abi: registrarAbi, functionName: 'operatorOf', args: [label] })) as {
    registry: Address;
  };
  if (op.registry === zeroAddress) {
    const records = operatorRecords(operatorName, reg, e.account, e.agentId, e.pk);
    // ENSIP-28: list the account only if the account itself consents (its PQ-signed consent, checked in steps
    // before it was created: make consent). Without it the operator is still named, just without the link.
    if (await accountConsents(h.client, e.account, consentDigest(operatorName, e.account))) {
      records.push(...consentRecords(operatorName, e.account, e.pk));
      log('  linked account confirmed by the account itself (ENSIP-28)');
    } else {
      log(`  no consent from ${e.account}: named without the ENSIP-28 link (run make consent first next time)`);
    }
    const tx = await send(s, REGISTRAR, registrarAbi, 'registerOperator', [label, ensOwner, recordKey, records]);
    log(`  named ${operatorName}: ${tx}`);
  } else {
    // A label is first come, first served. Services go under it only if the name pays this same account,
    // so nobody can list services under someone else's name.
    const owner = await resolveHederaAddress(s.client, operatorName);
    if (owner?.toLowerCase() !== e.account.toLowerCase()) {
      log(`  ${operatorName} belongs to ${owner}, not ${e.account}: skipped`);
      return;
    }
    log(`  ${operatorName} already named`);
  }
  const { registry } = (await s.client.readContract({ address: REGISTRAR, abi: registrarAbi, functionName: 'operatorOf', args: [label] })) as {
    registry: Address;
  };

  for (const svc of services) {
    const name = `${svc.label}.${operatorName}`;
    const node = namehash(name);
    let [tokenId] = (await h.client.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'serviceOf', args: [node] })) as [bigint, Address];
    if (tokenId === 0n) {
      const tx = await send(h, DIRECTORY, directoryAbi, 'list', [name, e.account, svc.context, svc.x402]);
      // The RPC can still answer from before the listing for a moment: read again until it shows the token.
      for (let i = 0; i < 5 && tokenId === 0n; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 2_000));
        [tokenId] = (await h.client.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'serviceOf', args: [node] })) as [bigint, Address];
      }
      log(`  listed ${name} in QueueDirectory as token #${tokenId}: ${tx}`);
    }
    const owner = await s.client.readContract({ address: registry, abi: registryAbi, functionName: 'getOwner', args: [labelId(svc.label)] });
    if (owner === zeroAddress) {
      const records = serviceRecords(name, svc, e.account, DIRECTORY, tokenId);
      const tx = await send(s, REGISTRAR, registrarAbi, 'registerService', [label, svc.label, records]);
      log(`  named ${name}: ${tx}`);
    } else {
      log(`  ${name} already named`);
    }
  }
}

/**
 * Takes a slashed account's services off Queue: delists each from QueueDirectory and removes its ENS name.
 * Its services are read from its own ERC-8004 registration file. Idempotent, like `handle`.
 */
export async function prune(h: Chain, s: Chain, account: Address, tx: Hash, log = console.log): Promise<void> {
  const agentId = await h.client.readContract({ address: account, abi: accountAbi, functionName: 'I_AGENT_ID' });
  const uri = await h.client.readContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: 'tokenURI', args: [agentId] });
  const reg = parseAgentUri(uri);
  const { label } = reg.queue;
  const operatorName = `${label}.${PARENT}`;
  log(`Slashed ${tx}: ${operatorName} (account ${account}) caught lying, pruning its services`);

  // Only prune names that pay this account: a label someone else holds is not this account's to lose.
  const owner = await resolveHederaAddress(s.client, operatorName);
  const ownsName = owner?.toLowerCase() === account.toLowerCase();
  const { registry } = (await s.client.readContract({ address: REGISTRAR, abi: registrarAbi, functionName: 'operatorOf', args: [label] })) as {
    registry: Address;
  };

  for (const svc of reg.queue.services) {
    const name = `${svc.label}.${operatorName}`;
    const [tokenId, listed] = (await h.client.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'serviceOf', args: [namehash(name)] })) as [bigint, Address];
    if (tokenId !== 0n && listed.toLowerCase() === account.toLowerCase()) {
      log(`  delisted ${name} (token #${tokenId}): ${await send(h, DIRECTORY, directoryAbi, 'delist', [namehash(name)])}`);
    }
    if (ownsName && registry !== zeroAddress) {
      const named = await s.client.readContract({ address: registry, abi: registryAbi, functionName: 'getOwner', args: [labelId(svc.label)] });
      if (named !== zeroAddress) log(`  removed ${name}: ${await send(s, REGISTRAR, registrarAbi, 'pruneService', [label, svc.label])}`);
    }
  }
}

/** A label's id in an ENSv2 registry: its labelhash. */
const labelId = (label: string): bigint => BigInt(keccak256(toBytes(label)));

/** The state file: where to read from next, and the events waiting to be tried again (retry.ts). */
type State = { nextBlock: bigint; failed: Failed[] };

function loadState(): State {
  if (!existsSync(STATE)) return { nextBlock: FACTORY_DEPLOY_BLOCK, failed: [] };
  const raw = JSON.parse(readFileSync(STATE, 'utf8'));
  return { nextBlock: BigInt(raw.nextBlock), failed: parseFailed(raw.failed) };
}

function saveState(st: State): void {
  writeFileSync(STATE, JSON.stringify({ nextBlock: st.nextBlock.toString(), failed: st.failed }, null, 2) + '\n');
}

/** An ERC-8004 update, if it comes from an account the factory made: only those hold a bond. Else null. */
async function fromUpdate(h: Chain, agentId: bigint, agentURI: string, tx: Hash): Promise<Created | null> {
  const account = await h.client.readContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: 'ownerOf', args: [agentId] });
  const bond = await h.client.readContract({ address: BOND_MANAGER, abi: bondAbi, functionName: 'bondOf', args: [account] });
  if (bond === 0n) return null;
  const pk = await h.client.readContract({ address: account, abi: accountAbi, functionName: 'publicKey' });
  return { event: 'URIUpdated', account, agentId, pk, agentURI, tx };
}

type NamerLog = Awaited<ReturnType<typeof readLogs>>[number];

/** The three events the Namer acts on, in blocks from..to, in chain order. */
async function readLogs(h: Chain, from: bigint, to: bigint) {
  const [created, updated, caught] = await Promise.all([
    h.client.getLogs({ address: FACTORY, event: operatorCreated, fromBlock: from, toBlock: to }),
    h.client.getLogs({ address: IDENTITY_REGISTRY, event: uriUpdated, fromBlock: from, toBlock: to }),
    h.client.getLogs({ address: BOND_MANAGER, event: slashed, fromBlock: from, toBlock: to }),
  ]);
  return [...created, ...updated, ...caught].sort((a, b) =>
    a.blockNumber === b.blockNumber ? a.logIndex! - b.logIndex! : a.blockNumber! < b.blockNumber! ? -1 : 1,
  );
}

/** Acts on one event: prunes a slashed account, or names an operator and its services. */
async function processLog(h: Chain, s: Chain, l: NamerLog): Promise<void> {
  if (l.eventName === 'Slashed') {
    await prune(h, s, (l.args as { account: Address }).account, l.transactionHash!);
    return;
  }
  let e: Created | null;
  if (l.eventName === 'OperatorCreated') {
    const a = l.args as { account: Address; agentId: bigint; pk: Hex; agentURI: string };
    e = { event: 'OperatorCreated', ...a, tx: l.transactionHash! };
  } else {
    const a = l.args as { agentId: bigint; newURI: string };
    e = await fromUpdate(h, a.agentId, a.newURI, l.transactionHash!);
  }
  if (e) await handle(h, s, e);
}

const reason = (err: unknown) => (err as Error).message.split('\n')[0];
const ref = (l: { transactionHash: Hash | null; blockNumber: bigint | null; logIndex: number | null }) => ({
  tx: l.transactionHash!,
  block: l.blockNumber!,
  logIndex: l.logIndex!,
});

/** Runs one event; on failure, queues it to be tried again later (or drops it after the last try). */
async function attempt(h: Chain, s: Chain, st: State, l: NamerLog, now = Date.now()): Promise<void> {
  try {
    await processLog(h, s, l);
    st.failed = succeeded(st.failed, ref(l));
  } catch (err) {
    // A failure must not stop everyone else from being named: queue it and carry on.
    const r = recordFailure(st.failed, ref(l), reason(err), now);
    st.failed = r.queue;
    if (r.gaveUp) console.error(`  gave up on ${l.transactionHash} after ${r.entry.attempts} tries: ${r.entry.error}`);
    else console.error(`  failed ${l.transactionHash} (try ${r.entry.attempts}), will retry in ${Math.round((r.entry.nextAt - now) / 1000)} s: ${r.entry.error}`);
  }
}

/** Tries again each queued event that is due: its log is read back from its block. */
async function retryDue(h: Chain, s: Chain, st: State): Promise<void> {
  for (const f of due(st.failed, Date.now())) {
    const block = BigInt(f.block);
    const l = (await readLogs(h, block, block)).find((x) => x.transactionHash?.toLowerCase() === f.tx.toLowerCase() && x.logIndex === f.logIndex);
    if (!l) {
      console.error(`  retry: ${f.tx} is no longer in block ${f.block}, dropped`);
      st.failed = succeeded(st.failed, f);
      continue;
    }
    console.log(`retrying ${f.tx} (try ${f.attempts + 1})`);
    await attempt(h, s, st, l);
    if (!st.failed.some((x) => keyOf(x) === keyOf(f))) console.log(`  retry of ${f.tx} went through`);
    saveState(st);
  }
}

/** Retries what is due, then reads the events from the cursor to the head, in chunks Hashio accepts, in order. */
async function catchUp(h: Chain, s: Chain): Promise<void> {
  const st = loadState();
  await retryDue(h, s, st);
  const head = await h.client.getBlockNumber();
  for (let from = st.nextBlock; from <= head; from += LOG_CHUNK) {
    const to = from + LOG_CHUNK - 1n > head ? head : from + LOG_CHUNK - 1n;
    for (const l of await readLogs(h, from, to)) await attempt(h, s, st, l);
    st.nextBlock = to + 1n;
    saveState(st);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { hedera, sepolia: sep } = chains();
  const start = loadState();
  console.log(`Namer ${hedera.wallet.account!.address}: watching AgentFactory ${FACTORY}, ERC-8004 and slashes from block ${start.nextBlock}`);
  if (start.failed.length) console.log(`  ${start.failed.length} failed event(s) waiting to be retried`);
  await catchUp(hedera, sep);
  if (!process.argv.includes('--once')) {
    for (;;) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      await catchUp(hedera, sep).catch((err) => console.error(`poll failed: ${(err as Error).message.split('\n')[0]}`));
    }
  }
}

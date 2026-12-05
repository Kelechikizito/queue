// Opens a channel for a buyer. Two kinds of buyer, one flow:
//   - an AgentAccount (Queue's own agents): each call is signed by its SLH-DSA key, checked in steps on
//     SlhDsaStepVerifier and carried by the relayer, which pays the gas
//   - a plain wallet (an outside agent): it sends its own transactions and pays its own gas
// Steps:
//   1. once: USDC.approve(escrow, allowance), so later opens need no approval
//   2. ChannelEscrow.open(serviceNode, payee, deposit, duration)   ← for an AgentAccount, the buyer's PQ check
// The payee is the address the buyer just resolved from ENS; the escrow refuses it unless QueueDirectory agrees.

import {
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  type Address,
  type Hash,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { hederaTestnet } from 'viem/chains';

import type { AgentKeys } from '../keys.ts';
import { DIRECTORY } from '../namer/config.ts';
import { escrowAbi } from '../provider/chain.ts';
import { OPEN } from '../provider/channels.ts';
import { relay, USDC } from '../relayer/relay.ts';
import type { ServiceInfo } from './lookup.ts';
import type { Tab, TabBook } from './tab.ts';

const openAbi = parseAbi([
  'function open(bytes32 serviceNode, address payee, uint256 amount, uint256 duration) returns (uint256)',
  'event Opened(uint256 indexed channelId, address indexed buyer, bytes32 indexed serviceNode, address payee, uint256 deposit, uint256 expiresAt, uint256 feeBps)',
]);
const directoryAbi = parseAbi(['function serviceOf(bytes32 serviceNode) view returns (uint256 tokenId, address account)']);

/** Who pays: its address, and how it makes a call. Returns the transaction that ran the call. */
export type Payer = { address: Address; kind: string; call: (target: Address, data: Hex, log: (line: string) => void) => Promise<Hash> };

/** An AgentAccount: the agent's PQ key signs, the relayer carries. */
export function accountPayer(publicClient: PublicClient, relayer: WalletClient, agent: AgentKeys, account: Address): Payer {
  return {
    address: account,
    kind: 'AgentAccount (each call PQ-signed)',
    call: async (target, data, log) => (await relay(publicClient, relayer, agent, account, { target, value: 0n, data }, log)).execute,
  };
}

/** A plain wallet: it sends and pays for its own transactions. */
export function walletPayer(publicClient: PublicClient, wallet: WalletClient, account: LocalAccount): Payer {
  return {
    address: account.address,
    kind: 'plain wallet (ECDSA)',
    call: async (target, data, log) => {
      const gas = await publicClient.estimateGas({ account, to: target, data });
      const hash = await wallet.sendTransaction({ account, to: target, data, chain: hederaTestnet, gas: (gas * 3n) / 2n });
      const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (r.status !== 'success') throw new Error(`reverted: ${hash}`);
      log(`sent: ${hash} (gas ${r.gasUsed})`);
      return hash;
    },
  };
}

export type OpenArgs = {
  publicClient: PublicClient;
  payer: Payer;
  escrow: Address;
  info: ServiceInfo;
  deposit: bigint;
  duration: bigint;
  /** What to approve when the allowance is short: at least the deposit. */
  allowance: bigint;
  log?: (line: string) => void;
};

export async function openChannel(a: OpenArgs): Promise<[bigint, Tab]> {
  const log = a.log ?? console.log;
  const { publicClient: c, info, payer } = a;

  // Checks that cost nothing, before any signature or gas is spent.
  const [tokenId, listed] = await c.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'serviceOf', args: [info.node] });
  if (tokenId === 0n) throw new Error(`${info.name} isn't listed in QueueDirectory`);
  if (listed.toLowerCase() !== info.payee.toLowerCase()) throw new Error(`ENS says ${info.payee}, QueueDirectory says ${listed}: not paying`);
  const balance = await c.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [payer.address] });
  if (balance < a.deposit) throw new Error(`${payer.address} holds ${balance} USDC units, needs ${a.deposit}`);

  const allowed = await c.readContract({ address: USDC, abi: erc20Abi, functionName: 'allowance', args: [payer.address, a.escrow] });
  if (allowed < a.deposit) {
    const amount = a.allowance > a.deposit ? a.allowance : a.deposit;
    log(`approve: the escrow may take up to ${amount} USDC units`);
    await payer.call(USDC, encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [a.escrow, amount] }), log);
  }

  log(`open: ${a.deposit} USDC units for ${info.name}, paid to ${info.payee}, for ${a.duration} s`);
  const data = encodeFunctionData({ abi: openAbi, functionName: 'open', args: [info.node, info.payee, a.deposit, a.duration] });
  const tx = await payer.call(a.escrow, data, log);

  const receipt = await c.getTransactionReceipt({ hash: tx });
  for (const l of receipt.logs) {
    try {
      const e = decodeEventLog({ abi: openAbi, data: l.data, topics: l.topics });
      if (e.eventName !== 'Opened' || e.args.buyer.toLowerCase() !== payer.address.toLowerCase()) continue;
      const tab: Tab = {
        service: info.name,
        serviceNode: info.node,
        payee: info.payee,
        escrow: a.escrow,
        chainId: (await c.getChainId()).toString(),
        deposit: e.args.deposit.toString(),
        expiresAt: Number(e.args.expiresAt),
        opened: tx,
        spent: '0',
        receipts: [],
      };
      return [e.args.channelId, tab];
    } catch {
      // another contract's event
    }
  }
  throw new Error(`no Opened event in ${tx}`);
}

/** The escrow's view of a channel, to check a tab against it. */
export async function channelOnChain(c: PublicClient, escrow: Address, channelId: bigint) {
  return c.readContract({ address: escrow, abi: escrowAbi, functionName: 'channelOf', args: [channelId] });
}

/**
 * The buyer's newest channel to the service that is open on-chain, has `margin` seconds left and room for `need`
 * more; else a new one. Returns its id, its tab, and whether it was just opened.
 */
export async function ensureChannel(book: TabBook, a: OpenArgs & { margin: number; need: bigint }): Promise<[bigint, Tab, boolean]> {
  const now = Math.floor(Date.now() / 1000);
  const current = book.current(a.info.name, now, a.margin);
  if (current) {
    const [id, tab] = current;
    const onChain = await channelOnChain(a.publicClient, a.escrow, id);
    if (onChain.status !== OPEN) {
      tab.closed = `status ${onChain.status} on-chain`;
      book.save();
    } else if (BigInt(tab.spent) + a.need <= BigInt(tab.deposit)) {
      return [id, tab, false];
    }
  }
  const [id, tab] = await openChannel(a);
  book.tabs[id.toString()] = tab;
  book.save();
  return [id, tab, true];
}

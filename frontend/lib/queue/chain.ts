// Where Queue lives: the deployed addresses (documents/deployments.md) and the two chains' clients.
// Hedera testnet holds the money and the proofs; Sepolia holds the names.

import { createPublicClient, defineChain, http, type Address, type PublicClient } from 'viem';
import { sepolia } from 'viem/chains';

export const HEDERA_RPC = process.env.HEDERA_RPC_URL ?? 'https://testnet.hashio.io/api';
export const MIRROR = 'https://testnet.mirrornode.hedera.com';
export const HASHSCAN = 'https://hashscan.io/testnet';

export const hederaTestnet = defineChain({
  id: 296,
  name: 'Hedera testnet',
  nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 },
  rpcUrls: { default: { http: [HEDERA_RPC] } },
});

/** Hedera testnet contracts (checkpoints 10–11). The redeploy at 22 replaces them. */
export const ESCROW: Address = '0x4c109B711E59fa9ca08591873AC1469B0329DAd9';
export const DIRECTORY: Address = '0x15e7eaEa79ae38f93A2F869ED3811BCAd1aC0723';
export const FACTORY: Address = '0x198ECb0773E1e56411577596dD88D41D617206B0';

/** Sepolia: QueueRegistrar, which hands out <label>.queue.eth (first come, first served). */
export const REGISTRAR: Address = '0x284BFa7c48B6C556c0084881965Bfff0837423B6';

/** USDC on Hedera testnet: token id for `exact`, EVM address for ENSIP-31. */
export const USDC_TOKEN_ID = '0.0.429274';
export const USDC_HEDERA: Address = '0x0000000000000000000000000000000000068cDa';

/** The service the live demo asks, and bob's ledger topic. */
export const DEMO_SERVICE = 'research.bob.queue.eth';
export const BOB_ACCOUNT: Address = '0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7';
export const BOB_TOPIC = '0.0.11743012';

export const hederaClient = (): PublicClient =>
  createPublicClient({ chain: hederaTestnet, transport: http(HEDERA_RPC) }) as PublicClient;

/** viem's Sepolia Universal Resolver is ENSv2's. */
export const sepoliaClient = (): PublicClient =>
  createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) }) as PublicClient;

/** The Hedera account id (0.0.x) behind an EVM address, from the mirror node. */
export async function accountIdOf(address: Address): Promise<string> {
  const res = await fetch(`${MIRROR}/api/v1/accounts/${address}`);
  if (!res.ok) throw new Error(`no Hedera account for ${address}`);
  return ((await res.json()) as { account: string }).account;
}

export const txLink = (tx: string) => `${HASHSCAN}/transaction/${tx}`;
export const topicLink = (topic: string) => `${HASHSCAN}/topic/${topic}`;
export const accountLink = (account: string) => `${HASHSCAN}/account/${account}`;

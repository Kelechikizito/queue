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

/** Hedera testnet contracts, redeployed at checkpoint 22. */
export const ESCROW: Address = '0x238eaBb45a18E2D0eBC06e5B2c1966Aa938Fcb39';
export const DIRECTORY: Address = '0x7c3A6BbC65A5b590335984cE671cA579F17E8367';
export const FACTORY: Address = '0xe416E3c25F5F041607FC0e760EB7ECa0f6E1CfA0';

/** Sepolia: QueueRegistrar, which hands out <label>.queue.eth (first come, first served). */
export const REGISTRAR: Address = '0xD739Ffb80d636722EcCB9c836bb8b0Af35CA425f';

/** USDC on Hedera testnet: token id for `exact`, EVM address for ENSIP-31. */
export const USDC_TOKEN_ID = '0.0.429274';
export const USDC_HEDERA: Address = '0x0000000000000000000000000000000000068cDa';

/** The service the live demo asks, and bob's ledger topic. */
export const DEMO_SERVICE = 'research.bob.queue.eth';
export const BOB_ACCOUNT: Address = '0x04f8D847755984320aDAA691cAcAE5bb6f00Fb79';
export const BOB_TOPIC = '0.0.11754375';

/** The key vault: agent kits locked to their creators' passkeys (checkpoint 22e). Only the guardian-relay wallet posts. */
export const VAULT_TOPIC = '0.0.11761933';

/** Who pays to settle Queue's payments, for telling sales from top-ups: the x402 facilitator pays the fee of every
 *  `exact` payment (its account opens the transaction id), and ChannelEscrow pays out closed channels. */
export const FACILITATOR_ACCOUNT = '0.0.11744388';
export const ESCROW_ACCOUNT = '0.0.11754245';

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

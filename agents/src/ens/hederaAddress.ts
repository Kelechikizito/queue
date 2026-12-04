// Looks up the Hedera address an ENS name points to: its `addr` record for Hedera's coin type.
// ENS keeps one address per chain, keyed by coin type (ENSIP-11): 0x80000000 | chainId.
// For Hedera testnet (296) that is 2147483944.

import { createPublicClient, http, type Address, type PublicClient } from 'viem';
import { sepolia } from 'viem/chains';
import { normalize, toCoinType } from 'viem/ens';

export const HEDERA_TESTNET_CHAIN_ID = 296;
export const HEDERA_TESTNET_COIN_TYPE = toCoinType(HEDERA_TESTNET_CHAIN_ID); // 2147483944n

/** A Sepolia client. viem's built-in Sepolia Universal Resolver is ENSv2's (`0xeeee…eeee`). */
export function sepoliaClient(rpcUrl?: string): PublicClient {
  return createPublicClient({ chain: sepolia, transport: http(rpcUrl) }) as PublicClient;
}

/** The name's Hedera testnet address, or null if it has none. */
export async function resolveHederaAddress(client: PublicClient, name: string): Promise<Address | null> {
  return client.getEnsAddress({ name: normalize(name), coinType: HEDERA_TESTNET_COIN_TYPE });
}

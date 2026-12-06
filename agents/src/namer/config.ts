// Where the Namer reads and writes. Every address is in documents/deployments.md.

import type { Address } from 'viem';

/** Hedera testnet (296). */
export const FACTORY: Address = '0xe416E3c25F5F041607FC0e760EB7ECa0f6E1CfA0';
export const FACTORY_DEPLOY_BLOCK = 43_984_062n;
export const DIRECTORY: Address = '0x7c3A6BbC65A5b590335984cE671cA579F17E8367';
export const BOND_MANAGER: Address = '0x0a290ec6A169850D927163E8448Efe384eBE110E';
export const IDENTITY_REGISTRY: Address = '0x8004A818BFB912233c491871b3d84c89A494BD9e';
export const HEDERA_CHAIN_ID = 296n;

/** Sepolia: the ENSv2 set the Universal Resolver reads. */
export const REGISTRAR: Address = '0xD739Ffb80d636722EcCB9c836bb8b0Af35CA425f';
export const PARENT = 'queue.eth';

/** ENSIP-11 coin type for Hedera testnet: 0x80000000 | 296. */
export const COIN_TYPE_HEDERA = 2147483944n;

/** Hashio refuses eth_getLogs ranges much past this. */
export const LOG_CHUNK = 1000n;

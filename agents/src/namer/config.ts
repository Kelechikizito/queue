// Where the Namer reads and writes. Every address is in documents/deployments.md.

import type { Address } from 'viem';

/** Hedera testnet (296). */
export const FACTORY: Address = '0x198ECb0773E1e56411577596dD88D41D617206B0';
export const FACTORY_DEPLOY_BLOCK = 43_937_134n;
export const DIRECTORY: Address = '0x15e7eaEa79ae38f93A2F869ED3811BCAd1aC0723';
export const BOND_MANAGER: Address = '0x98aB1Ec558274fA9cBaD341ae381A17360a23a7C';
export const IDENTITY_REGISTRY: Address = '0x8004A818BFB912233c491871b3d84c89A494BD9e';
export const HEDERA_CHAIN_ID = 296n;

/** Sepolia: the ENSv2 set the Universal Resolver reads. */
export const REGISTRAR: Address = '0x284BFa7c48B6C556c0084881965Bfff0837423B6';
export const PARENT = 'queue.eth';

/** ENSIP-11 coin type for Hedera testnet: 0x80000000 | 296. */
export const COIN_TYPE_HEDERA = 2147483944n;

/** Hashio refuses eth_getLogs ranges much past this. */
export const LOG_CHUNK = 1000n;

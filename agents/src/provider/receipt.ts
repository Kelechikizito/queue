// The receipt a provider signs for every call: "on channel C, for service S, I answered request R with output O
// from model M, and you owe a total of X". An EIP-712 message, so a contract can rebuild it later (spot checks,
// checkpoint 17), signed with the provider's SLH-DSA key under its own context. The buyer checks it against
// the operator's `queue.pq-pubkey` in ENS.

import { hashTypedData, hexToBytes, keccak256, toBytes, type Address, type Hex } from 'viem';

import { sign, verify } from '../pq/slhDsa.ts';

export const CTX_RECEIPT = new TextEncoder().encode('queue/receipt/v1');

export type Receipt = {
  channelId: bigint;
  serviceNode: Hex;
  requestHash: Hex;
  outputHash: Hex;
  modelHash: Hex;
  cumulativeAmount: bigint;
};

export const receiptTypes = {
  Receipt: [
    { name: 'channelId', type: 'uint256' },
    { name: 'serviceNode', type: 'bytes32' },
    { name: 'requestHash', type: 'bytes32' },
    { name: 'outputHash', type: 'bytes32' },
    { name: 'modelHash', type: 'bytes32' },
    { name: 'cumulativeAmount', type: 'uint256' },
  ],
} as const;

export function receiptDomain(chainId: bigint, escrow: Address) {
  return { name: 'Queue Receipt', version: '1', chainId, verifyingContract: escrow } as const;
}

export function receiptDigest(chainId: bigint, escrow: Address, receipt: Receipt): Hex {
  return hashTypedData({ domain: receiptDomain(chainId, escrow), types: receiptTypes, primaryType: 'Receipt', message: receipt });
}

/** keccak256 of the text, as UTF-8: how requests and outputs are hashed. */
export const textHash = (text: string): Hex => keccak256(toBytes(text));

export function signReceipt(digest: Hex, secretKey: Uint8Array): Uint8Array {
  return sign(hexToBytes(digest), secretKey, CTX_RECEIPT);
}

export function verifyReceipt(digest: Hex, signature: Uint8Array, publicKey: Uint8Array): boolean {
  return verify(signature, hexToBytes(digest), publicKey, CTX_RECEIPT);
}

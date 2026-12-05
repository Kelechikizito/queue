// Copied from agents/src/provider/receipt.ts and agents/src/provider/exact.ts (Vercel builds only frontend/).
// The receipt a provider signs for every call, as an EIP-712 digest, checked against the operator's SLH-DSA key.

import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { hashTypedData, hexToBytes, keccak256, toBytes, type Address, type Hex } from 'viem';

export const CTX_RECEIPT = new TextEncoder().encode('queue/receipt/v1');

export type Receipt = {
  channelId: bigint;
  serviceNode: Hex;
  requestHash: Hex;
  outputHash: Hex;
  modelHash: Hex;
  cumulativeAmount: bigint;
};

const receiptTypes = {
  Receipt: [
    { name: 'channelId', type: 'uint256' },
    { name: 'serviceNode', type: 'bytes32' },
    { name: 'requestHash', type: 'bytes32' },
    { name: 'outputHash', type: 'bytes32' },
    { name: 'modelHash', type: 'bytes32' },
    { name: 'cumulativeAmount', type: 'uint256' },
  ],
} as const;

export function receiptDigest(chainId: bigint, escrow: Address, receipt: Receipt): Hex {
  return hashTypedData({
    domain: { name: 'Queue Receipt', version: '1', chainId, verifyingContract: escrow },
    types: receiptTypes,
    primaryType: 'Receipt',
    message: receipt,
  });
}

/** keccak256 of the text, as UTF-8: how requests and outputs are hashed. */
export const textHash = (text: string): Hex => keccak256(toBytes(text));

/** An `exact` receipt's channelId: the hash of the Hedera transaction id that paid. */
export const exactReceiptId = (transaction: string): bigint => BigInt(keccak256(toBytes(transaction)));

export function verifyReceipt(digest: Hex, signature: Uint8Array, publicKey: Uint8Array): boolean {
  return slh_dsa_sha2_128s.verify(signature, hexToBytes(digest), publicKey, { context: CTX_RECEIPT });
}

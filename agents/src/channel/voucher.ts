// The voucher a buyer signs for ChannelEscrow: "on channel C, for service S, I owe a total of X".
// An EIP-712 message; must match ChannelEscrow.voucherDigest byte for byte. A post-quantum buyer (an AgentAccount)
// signs the digest with SLH-DSA under CTX_ERC1271, and the escrow asks the account through ERC-1271.

import { hashTypedData, type Address, type Hex } from 'viem';

export type Voucher = { channelId: bigint; serviceNode: Hex; cumulativeAmount: bigint };

export const voucherTypes = {
  Voucher: [
    { name: 'channelId', type: 'uint256' },
    { name: 'serviceNode', type: 'bytes32' },
    { name: 'cumulativeAmount', type: 'uint256' },
  ],
} as const;

export function escrowDomain(chainId: bigint, escrow: Address) {
  return { name: 'Queue ChannelEscrow', version: '1', chainId, verifyingContract: escrow } as const;
}

/** The 32-byte hash the buyer signs. */
export function voucherDigest(chainId: bigint, escrow: Address, voucher: Voucher): Hex {
  return hashTypedData({ domain: escrowDomain(chainId, escrow), types: voucherTypes, primaryType: 'Voucher', message: voucher });
}

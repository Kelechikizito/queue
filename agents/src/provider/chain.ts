// What the provider reads from Hedera: ChannelEscrow's channels, QueueDirectory's listing, and the buyer's key.

import { hexToBytes, parseAbi, type Address, type Hex, type PublicClient } from 'viem';

import type { Escrow } from './channels.ts';

/** ChannelEscrow on Hedera testnet, checkpoint 11 (documents/deployments.md). */
export const ESCROW: Address = '0x4c109B711E59fa9ca08591873AC1469B0329DAd9';

export const escrowAbi = parseAbi([
  'struct Channel { address buyer; uint48 expiresAt; uint16 feeBps; uint8 status; address payee; bytes32 serviceNode; uint256 deposit; }',
  'function channelOf(uint256 channelId) view returns (Channel)',
  'function close(uint256 channelId, uint256 voucherAmount, uint256 claimed, bytes signature)',
  'function voucherDigest(uint256 channelId, uint256 cumulativeAmount) view returns (bytes32)',
  'error ChannelEscrow__NotOpen(uint256 channelId)',
  'error ChannelEscrow__NotPayee(address payee)',
  'error ChannelEscrow__Expired(uint256 expiresAt)',
  'error ChannelEscrow__BadVoucher()',
]);

const accountAbi = parseAbi(['function publicKey() view returns (bytes)']);

export function escrowReader(client: PublicClient, escrow: Address = ESCROW): Escrow {
  return {
    async channelOf(channelId) {
      const c = await client.readContract({ address: escrow, abi: escrowAbi, functionName: 'channelOf', args: [channelId] });
      return { buyer: c.buyer, expiresAt: c.expiresAt, status: c.status, payee: c.payee, serviceNode: c.serviceNode, deposit: c.deposit };
    },
    async pqKeyOf(buyer) {
      const code = await client.getCode({ address: buyer });
      if (!code || code === '0x') return null;
      try {
        const pk = await client.readContract({ address: buyer, abi: accountAbi, functionName: 'publicKey' });
        return pk.length === 2 + 64 ? hexToBytes(pk) : null;
      } catch {
        return null;
      }
    },
    async verifyWallet(buyer: Address, digest: Hex, signature: Hex) {
      return client.verifyHash({ address: buyer, hash: digest, signature });
    },
  };
}

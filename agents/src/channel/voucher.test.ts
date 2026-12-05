import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, keccak256, namehash, toHex, concat } from 'viem';

import { voucherDigest } from './voucher.ts';

// The digest worked out by hand from EIP-712's definition, independent of viem's typed-data code.
test('voucherDigest is EIP-712 over ChannelEscrow\'s domain', () => {
  const escrow = '0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f';
  const node = namehash('llama-70b.alice.queue.eth');
  const domainSep = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }],
      [
        keccak256(toHex('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)')),
        keccak256(toHex('Queue ChannelEscrow')),
        keccak256(toHex('1')),
        296n,
        escrow,
      ],
    ),
  );
  const struct = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'uint256' }],
      [keccak256(toHex('Voucher(uint256 channelId,bytes32 serviceNode,uint256 cumulativeAmount)')), 7n, node, 3_000_000n],
    ),
  );
  const expected = keccak256(concat(['0x1901', domainSep, struct]));

  assert.equal(voucherDigest(296n, escrow, { channelId: 7n, serviceNode: node, cumulativeAmount: 3_000_000n }), expected);
});

test('voucherDigest changes with the amount, the channel and the escrow', () => {
  const escrow = '0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f';
  const v = { channelId: 1n, serviceNode: namehash('llama-70b.alice.queue.eth'), cumulativeAmount: 1n };
  const base = voucherDigest(296n, escrow, v);
  assert.notEqual(voucherDigest(296n, escrow, { ...v, cumulativeAmount: 2n }), base);
  assert.notEqual(voucherDigest(296n, escrow, { ...v, channelId: 2n }), base);
  assert.notEqual(voucherDigest(296n, '0x0000000000000000000000000000000000000001', v), base);
  assert.notEqual(voucherDigest(31337n, escrow, v), base);
});

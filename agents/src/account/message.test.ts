import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytesToHex, encodeAbiParameters, keccak256 } from 'viem';

import { CTX_ERC1271, CTX_EXECUTE, executeMessage } from './message.ts';

const call = {
  chainId: 296n,
  account: '0x1111111111111111111111111111111111111111',
  nonce: 0n,
  target: '0x2222222222222222222222222222222222222222',
  value: 100_000_000n,
  data: '0x',
} as const;

test('the message is 32 bytes and changes with every field', () => {
  const base = bytesToHex(executeMessage(call));
  assert.equal(executeMessage(call).length, 32);
  for (const changed of [
    { ...call, chainId: 295n },
    { ...call, account: '0x3333333333333333333333333333333333333333' as const },
    { ...call, nonce: 1n },
    { ...call, target: '0x3333333333333333333333333333333333333333' as const },
    { ...call, value: 1n },
    { ...call, data: '0x00' as const },
  ]) {
    assert.notEqual(bytesToHex(executeMessage(changed)), base, 'a field is not in the message');
  }
});

test('data is hashed before encoding, as in AgentAccount.messageOf', () => {
  const expected = keccak256(
    encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }],
      [296n, call.account, 0n, call.target, 100_000_000n, keccak256('0x')],
    ),
  );
  assert.equal(bytesToHex(executeMessage(call)), expected);
});

test('the two contexts differ', () => {
  assert.notDeepEqual(CTX_EXECUTE, CTX_ERC1271);
});

// The messages an AgentAccount's PQ key signs. Must match AgentAccount.sol byte for byte:
// `messageOf` for calls (CTX_EXECUTE), and a raw 32-byte hash for ERC-1271 approvals (CTX_ERC1271).

import { encodeAbiParameters, hexToBytes, keccak256, type Address, type Hex } from 'viem';

const enc = (s: string) => new TextEncoder().encode(s);

export const CTX_EXECUTE = enc('queue/agent-account/execute/v1');
export const CTX_ERC1271 = enc('queue/agent-account/erc1271/v1');

export type Call = { chainId: bigint; account: Address; nonce: bigint; target: Address; value: bigint; data: Hex };

/** keccak256(abi.encode(chainid, account, nonce, target, value, keccak256(data))), as 32 bytes. */
export function executeMessage(call: Call): Uint8Array {
  const encoded = encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }],
    [call.chainId, call.account, call.nonce, call.target, call.value, keccak256(call.data)],
  );
  return hexToBytes(keccak256(encoded));
}

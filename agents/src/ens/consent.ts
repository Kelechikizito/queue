// ENSIP-28 (ENS Name Owned Accounts): alice.queue.eth lists the AgentAccount it operates on Hedera, and the account
// proves it agreed. The proof is an EIP-712 `Consent` the account accepts through ERC-1271. Our AgentAccount says
// yes when its SLH-DSA key signed the digest under CTX_ERC1271 and that signature was checked in steps on the step
// verifier (AgentAccount.isValidSignature). So the consent is quantum-safe, and checked on Hedera before it is used.
//
// The record's `signature` must not be empty (ENSIP-28), but our account doesn't read it. We store the step
// verifier's `messageKey` for the checked signature: 32 bytes anyone can recompute, pointing at the `Verified` event
// for the 7.9 KB SLH-DSA signature, which would cost far too much Sepolia gas to store in ENS.

import {
  encodeAbiParameters,
  encodeFunctionData,
  hashTypedData,
  keccak256,
  namehash,
  parseAbi,
  toHex,
  decodeAbiParameters,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';

import { CTX_ERC1271 } from '../account/message.ts';
import { dnsEncode, resolverAbi } from '../namer/records.ts';

/** Where the names' records live (Sepolia): the EIP-712 domain's chainId. */
export const RECORDS_CHAIN_ID = 11_155_111n;
/** Where the listed accounts live (Hedera testnet). */
export const ACCOUNT_CHAIN_ID = 296n;
/**
 * When every Queue consent lapses: 2027-12-04 00:00 UTC, the day queue.eth itself expires. Fixed, so the operator
 * who signs and the Namer who writes the record build the same message without telling each other anything.
 * ENSIP-28 allows at most two years ahead; renew with queue.eth.
 */
export const CONSENT_EXPIRES_AT = 1_827_878_400n;

export const ERC1271_MAGIC = '0x1626ba7e';

const domain = { name: 'ENS Name Owned Accounts', version: '1', chainId: RECORDS_CHAIN_ID } as const;
const types = {
  Consent: [
    { name: 'node', type: 'bytes32' },
    { name: 'accountChainId', type: 'uint256' },
    { name: 'account', type: 'address' },
    { name: 'expiresAt', type: 'uint256' },
  ],
} as const;

/** The EIP-712 digest the account consents to: "name `name` may list me, `account` on Hedera, until `expiresAt`". */
export function consentDigest(name: string, account: Address, expiresAt = CONSENT_EXPIRES_AT): Hex {
  return hashTypedData({
    domain,
    types,
    primaryType: 'Consent',
    message: { node: namehash(name), accountChainId: ACCOUNT_CHAIN_ID, account, expiresAt },
  });
}

/** SlhDsaStepVerifier.messageKey(pk, CTX_ERC1271, digest): the step verifier's key for the checked signature. */
export function consentMessageKey(pk: Hex, digest: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }, { type: 'bytes' }], [pk, toHex(CTX_ERC1271), digest]));
}

export const accountsKey = (): string => `accounts[${ACCOUNT_CHAIN_ID}]`;
export const proofKey = (account: Address): string => `accounts[${ACCOUNT_CHAIN_ID}][${account.toLowerCase()}]`;

/** The two ENSIP-28 data records, as resolver setter calls for QueueRegistrar: the listing and its proof. */
export function consentRecords(name: string, account: Address, pk: Hex, expiresAt = CONSENT_EXPIRES_AT): Hex[] {
  const signature = consentMessageKey(pk, consentDigest(name, account, expiresAt));
  const listing = encodeAbiParameters([{ type: 'address' }], [account]);
  const proof = encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [expiresAt, signature]);
  const set = (key: string, value: Hex) =>
    encodeFunctionData({ abi: resolverAbi, functionName: 'setData', args: [dnsEncode(name), key, value] });
  return [set(accountsKey(), listing), set(proofKey(account), proof)];
}

const erc1271Abi = parseAbi(['function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)']);

/** Asks the account itself (on Hedera) whether it consents. A revert or any other answer is a no. */
export async function accountConsents(hedera: PublicClient, account: Address, digest: Hex, signature: Hex = '0x00'): Promise<boolean> {
  try {
    const r = await hedera.readContract({ address: account, abi: erc1271Abi, functionName: 'isValidSignature', args: [digest, signature] });
    return r.toLowerCase() === ERC1271_MAGIC;
  } catch {
    return false;
  }
}

/** Splits `accounts[296]`: consecutive 32-byte words, an address in the low 20 bytes of each. */
export function parseAccounts(value: Hex | null): Address[] {
  if (!value || value === '0x') return [];
  const b = value.slice(2);
  if (b.length % 64) return [];
  const out: Address[] = [];
  for (let i = 0; i < b.length; i += 64) out.push(`0x${b.slice(i + 24, i + 64)}`);
  return out;
}

/** Decodes a proof record; null if absent or malformed. */
export function parseProof(value: Hex | null): { expiresAt: bigint; signature: Hex } | null {
  if (!value || value === '0x') return null;
  try {
    const [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], value);
    return { expiresAt, signature };
  } catch {
    return null;
  }
}

/**
 * ENSIP-28 verification of one listed account, in the spec's order: the proof exists, isn't empty, hasn't lapsed and
 * isn't more than two years out; then the rebuilt Consent is checked by the account itself through ERC-1271.
 */
export async function verifyLinked(
  hedera: PublicClient,
  name: string,
  account: Address,
  proofValue: Hex | null,
  now = BigInt(Math.floor(Date.now() / 1000)),
): Promise<boolean> {
  const proof = parseProof(proofValue);
  if (!proof || proof.expiresAt === 0n || proof.signature === '0x') return false;
  if (now >= proof.expiresAt || proof.expiresAt > now + 2n * 365n * 86_400n) return false;
  return accountConsents(hedera, account, consentDigest(name, account, proof.expiresAt), proof.signature);
}

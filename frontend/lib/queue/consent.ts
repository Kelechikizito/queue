// Copied from agents/src/ens/consent.ts and agents/src/buyer/lookup.ts `linkedAccount` (Vercel builds only
// frontend/). ENSIP-28: does an operator's name list its AgentAccount, and does the account itself confirm it?
// The account answers through ERC-1271 on Hedera: yes only if its SLH-DSA key signed the consent and that signature
// was checked in steps on the step verifier.

import { decodeAbiParameters, hashTypedData, namehash, parseAbi, type Address, type Hex, type PublicClient } from 'viem';

const RECORDS_CHAIN_ID = 11_155_111n;
const ACCOUNT_CHAIN_ID = 296n;
const ERC1271_MAGIC = '0x1626ba7e';

const erc1271Abi = parseAbi(['function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)']);

export const accountsKey = `accounts[${ACCOUNT_CHAIN_ID}]`;
export const proofKey = (account: Address) => `accounts[${ACCOUNT_CHAIN_ID}][${account.toLowerCase()}]`;

export function consentDigest(name: string, account: Address, expiresAt: bigint): Hex {
  return hashTypedData({
    domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: RECORDS_CHAIN_ID },
    types: {
      Consent: [
        { name: 'node', type: 'bytes32' },
        { name: 'accountChainId', type: 'uint256' },
        { name: 'account', type: 'address' },
        { name: 'expiresAt', type: 'uint256' },
      ],
    },
    primaryType: 'Consent',
    message: { node: namehash(name), accountChainId: ACCOUNT_CHAIN_ID, account, expiresAt },
  });
}

export function parseAccounts(value: Hex | null): Address[] {
  if (!value || value === '0x') return [];
  const b = value.slice(2);
  if (b.length % 64) return [];
  const out: Address[] = [];
  for (let i = 0; i < b.length; i += 64) out.push(`0x${b.slice(i + 24, i + 64)}`);
  return out;
}

function parseProof(value: Hex | null): { expiresAt: bigint; signature: Hex } | null {
  if (!value || value === '0x') return null;
  try {
    const [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], value);
    return { expiresAt, signature };
  } catch {
    return null;
  }
}

/** ENSIP-28's checks, in its order: the proof exists, isn't empty or lapsed or too far out; the account says yes. */
export async function verifyLinked(hedera: PublicClient, name: string, account: Address, proofValue: Hex | null): Promise<boolean> {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const proof = parseProof(proofValue);
  if (!proof || proof.expiresAt === 0n || proof.signature === '0x') return false;
  if (now >= proof.expiresAt || proof.expiresAt > now + 2n * 365n * 86_400n) return false;
  try {
    const digest = consentDigest(name, account, proof.expiresAt);
    const r = await hedera.readContract({ address: account, abi: erc1271Abi, functionName: 'isValidSignature', args: [digest, proof.signature] });
    return r.toLowerCase() === ERC1271_MAGIC;
  } catch {
    return false;
  }
}

/** Null if the name lists no Hedera accounts; false if it lists others or the proof fails; true if confirmed. */
export async function linkedAccount(
  data: (name: string, key: string) => Promise<Hex | null>,
  hedera: PublicClient,
  operator: string,
  account: Address,
): Promise<boolean | null> {
  const listed = parseAccounts(await data(operator, accountsKey));
  if (listed.length === 0) return null;
  if (!listed.some((a) => a.toLowerCase() === account.toLowerCase())) return false;
  return verifyLinked(hedera, operator, account, await data(operator, proofKey(account)));
}

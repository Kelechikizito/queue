import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeFunctionData, encodeAbiParameters, keccak256, namehash, toHex, type Address, type Hex, type PublicClient } from 'viem';

import { CTX_ERC1271 } from '../account/message.ts';
import { resolverAbi } from '../namer/records.ts';
import {
  accountsKey,
  CONSENT_EXPIRES_AT,
  consentDigest,
  consentMessageKey,
  consentRecords,
  parseAccounts,
  parseProof,
  proofKey,
  verifyLinked,
} from './consent.ts';

const ACCOUNT: Address = '0x02B6cC30dF2e3d1F3A64f5C220e958542706069E';
const PK: Hex = `0x${'ab'.repeat(32)}`;

// ENSIP-28's published constants.
const CONSENT_TYPEHASH = '0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d';
const SEPOLIA_SEPARATOR = '0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6';

test('the consent digest is EIP-712 over the spec type hash and the Sepolia domain separator', () => {
  const node = namehash('alice.queue.eth');
  const structHash = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }],
      [CONSENT_TYPEHASH, node, 296n, ACCOUNT, CONSENT_EXPIRES_AT],
    ),
  );
  const expected = keccak256(`0x1901${SEPOLIA_SEPARATOR.slice(2)}${structHash.slice(2)}`);
  assert.equal(consentDigest('alice.queue.eth', ACCOUNT), expected);
});

test('the consent binds the name, the account and the expiry', () => {
  const d = consentDigest('alice.queue.eth', ACCOUNT);
  assert.notEqual(consentDigest('bob.queue.eth', ACCOUNT), d);
  assert.notEqual(consentDigest('alice.queue.eth', '0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7'), d);
  assert.notEqual(consentDigest('alice.queue.eth', ACCOUNT, CONSENT_EXPIRES_AT + 1n), d);
});

test('the expiry is the day queue.eth expires, 2027-12-04', () => {
  assert.equal(new Date(Number(CONSENT_EXPIRES_AT) * 1000).toISOString(), '2027-12-04T00:00:00.000Z');
});

test('the stored signature is the step verifier messageKey: keccak256(abi.encode(pk, ctx, digest))', () => {
  const d = consentDigest('alice.queue.eth', ACCOUNT);
  const expected = keccak256(encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }, { type: 'bytes' }], [PK, toHex(CTX_ERC1271), d]));
  assert.equal(consentMessageKey(PK, d), expected);
});

test('the records: accounts[296] lists the account; its proof is (expiresAt, non-empty signature) under the lowercase key', () => {
  const [listing, proof] = consentRecords('alice.queue.eth', ACCOUNT, PK).map((c) => decodeFunctionData({ abi: resolverAbi, data: c }));
  assert.equal(listing.functionName, 'setData');
  assert.equal(listing.args![1], accountsKey());
  assert.equal(accountsKey(), 'accounts[296]');
  assert.deepEqual(parseAccounts(listing.args![2] as Hex), [ACCOUNT.toLowerCase()]);
  assert.equal(proof.args![1], proofKey(ACCOUNT));
  assert.equal(proofKey(ACCOUNT), `accounts[296][${ACCOUNT.toLowerCase()}]`);
  const p = parseProof(proof.args![2] as Hex)!;
  assert.equal(p.expiresAt, CONSENT_EXPIRES_AT);
  assert.equal(p.signature, consentMessageKey(PK, consentDigest('alice.queue.eth', ACCOUNT)));
});

/** A Hedera client whose account answers ERC-1271 with `answer` (or reverts), and records what it was asked. */
function fakeHedera(answer: Hex | Error) {
  const asked: Hex[] = [];
  const client = {
    readContract: async ({ args }: { args: [Hex, Hex] }) => {
      asked.push(args[0]);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as PublicClient;
  return { client, asked };
}

const proofOf = (expiresAt: bigint, signature: Hex = '0x01'): Hex =>
  encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [expiresAt, signature]);
const NOW = 1_796_000_000n; // 2026-12

test('verifyLinked: yes only when the account answers the ERC-1271 magic value for the rebuilt consent', async () => {
  const yes = fakeHedera('0x1626ba7e');
  assert.equal(await verifyLinked(yes.client, 'alice.queue.eth', ACCOUNT, proofOf(CONSENT_EXPIRES_AT), NOW), true);
  assert.deepEqual(yes.asked, [consentDigest('alice.queue.eth', ACCOUNT)]);
  assert.equal(await verifyLinked(fakeHedera('0xffffffff').client, 'alice.queue.eth', ACCOUNT, proofOf(CONSENT_EXPIRES_AT), NOW), false);
  assert.equal(await verifyLinked(fakeHedera(new Error('revert')).client, 'alice.queue.eth', ACCOUNT, proofOf(CONSENT_EXPIRES_AT), NOW), false);
});

test('verifyLinked refuses a missing, empty, lapsed or too-distant proof without asking the account', async () => {
  const f = fakeHedera('0x1626ba7e');
  assert.equal(await verifyLinked(f.client, 'alice.queue.eth', ACCOUNT, null, NOW), false);
  assert.equal(await verifyLinked(f.client, 'alice.queue.eth', ACCOUNT, proofOf(0n), NOW), false);
  assert.equal(await verifyLinked(f.client, 'alice.queue.eth', ACCOUNT, proofOf(CONSENT_EXPIRES_AT, '0x'), NOW), false);
  assert.equal(await verifyLinked(f.client, 'alice.queue.eth', ACCOUNT, proofOf(NOW), NOW), false);
  assert.equal(await verifyLinked(f.client, 'alice.queue.eth', ACCOUNT, proofOf(NOW + 3n * 365n * 86_400n), NOW), false);
  assert.equal(f.asked.length, 0);
});

test('parseAccounts reads several accounts and refuses a length that is not whole words', () => {
  const two = encodeAbiParameters([{ type: 'address' }, { type: 'address' }], [ACCOUNT, '0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7']);
  assert.equal(parseAccounts(two).length, 2);
  assert.deepEqual(parseAccounts('0x1234'), []);
  assert.deepEqual(parseAccounts(null), []);
});

test('the buyer: null when nothing is listed, false for an account not listed, true when listed and confirmed', async () => {
  const { linkedAccount } = await import('../buyer/lookup.ts');
  const records = new Map<string, Hex>();
  for (const call of consentRecords('alice.queue.eth', ACCOUNT, PK)) {
    const { args } = decodeFunctionData({ abi: resolverAbi, data: call });
    records.set(args![1] as string, args![2] as Hex);
  }
  const read = async (name: string, key: string) => (name === 'alice.queue.eth' ? (records.get(key) ?? null) : null);
  const yes = fakeHedera('0x1626ba7e').client;

  assert.equal(await linkedAccount(read, yes, 'bob.queue.eth', ACCOUNT), null);
  assert.equal(await linkedAccount(read, yes, 'alice.queue.eth', '0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7'), false);
  assert.equal(await linkedAccount(read, yes, 'alice.queue.eth', ACCOUNT), true);
  assert.equal(await linkedAccount(read, fakeHedera('0xffffffff').client, 'alice.queue.eth', ACCOUNT), false);
});

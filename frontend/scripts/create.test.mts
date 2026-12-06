// Creating an agent from the browser (checkpoint 22b). The page builds the registration file, the account's consent
// and its signature itself, so each copy must give exactly what the agents' originals give: one differing byte in
// the data: URI moves the account's address, and a different digest is a consent for nobody.   cd frontend && pnpm test

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { hexToBytes, type Address } from 'viem';

import { CTX_ERC1271 as AGENTS_CTX } from '../../agents/src/account/message.ts';
import { consentDigest, CONSENT_EXPIRES_AT as AGENTS_EXPIRY } from '../../agents/src/ens/consent.ts';
import { toDataUri as agentsDataUri, validate as agentsValidate } from '../../agents/src/namer/registration.ts';
import { planSteps as agentsPlan } from '../../agents/src/pq/stepPlan.ts';
import { keygen, sign } from '../../agents/src/pq/slhDsa.ts';
import {
  agentConsentDigest,
  buildRegistration,
  CONSENT_EXPIRES_AT,
  CTX_ERC1271,
  parseAgentUri,
  toDataUri,
  validate,
  type Draft,
} from '../lib/create/agent.ts';
import { kitOf, makeKeys, signConsent } from '../lib/create/keys.ts';
import { planSteps } from '../lib/create/stepPlan.ts';

const owner: Address = '0xDBC29E79b2B3b62C015AB598D0bb86681313d90F';
const recordKey: Address = '0x3574F878E8f0FB230aFcf0d6EEc2D92931359Cc3';
const account: Address = '0x799912da86993c0EEdA068CB991E93900684F03C';

const draft: Draft = {
  label: 'carol',
  // Non-ASCII on purpose: the browser's base64 must match Buffer's for UTF-8 text.
  description: 'Réponses rapides: chat answers — 速い, for agents.',
  services: [
    { label: 'chat', context: 'Llama 3.2 3B through Ollama.', x402: 'https://carol.example/x402', model: 'llama3.2:3b', price: '0.002 USDC / 1k tokens' },
    { label: 'research', context: 'A flat-priced report.', x402: 'https://carol.example/research', price: '0.01 USDC / call' },
  ],
};

test('the registration file is the one the Namer reads, as the same data: URI bytes', () => {
  const reg = buildRegistration(draft, owner.toLowerCase() as Address, recordKey);
  assert.deepEqual(reg, agentsValidate(reg));
  assert.equal(reg.queue.ensOwner, owner, 'addresses come back checksummed');
  assert.equal(toDataUri(reg), agentsDataUri(agentsValidate(reg)));
  assert.deepEqual(parseAgentUri(toDataUri(reg)), reg);
});

test('the same files are refused as the Namer refuses them', () => {
  const reg = buildRegistration(draft, owner, recordKey);
  assert.throws(() => validate({ ...reg, queue: { ...reg.queue, label: 'Carol' } }), /bad operator label/);
  assert.throws(() => validate({ ...reg, queue: { ...reg.queue, services: [reg.queue.services[0], reg.queue.services[0]] } }), /listed twice/);
  assert.throws(() => validate({ ...reg, queue: { ...reg.queue, ensOwner: '0x1234' } }), /must be addresses/);
  assert.throws(() => parseAgentUri('https://example.com/agent.json'), /data: URI/);
});

test('the consent digest and context are the agents’ own', () => {
  assert.equal(CONSENT_EXPIRES_AT, AGENTS_EXPIRY);
  assert.deepEqual(CTX_ERC1271, AGENTS_CTX);
  assert.equal(agentConsentDigest('carol', account), consentDigest('carol.queue.eth', account));
  assert.notEqual(agentConsentDigest('carol', account), agentConsentDigest('dave', account), 'it binds the name');
});

test('the copied step planner plans the same steps as the original', () => {
  const k = keygen(new Uint8Array(48).fill(7));
  const msg = hexToBytes(agentConsentDigest('carol', account));
  const sig = sign(msg, k.secretKey, CTX_ERC1271, { deterministic: true });
  const mine = planSteps(k.publicKey, msg, CTX_ERC1271, sig);
  const theirs = agentsPlan(k.publicKey, msg, CTX_ERC1271, sig);
  assert.deepEqual(mine.steps.map((s) => [s.layers, s.blocks]), theirs.steps.map((s) => [s.layers, s.blocks]));
  assert.deepEqual(mine.steps.map((s) => Buffer.from(s.bytes).toString('hex')), theirs.steps.map((s) => Buffer.from(s.bytes).toString('hex')));
});

test('keys made in the browser sign a consent the verifier can check in steps', () => {
  const keys = makeKeys();
  const sk = hexToBytes(keys.agent.secretKey);
  assert.equal(sk.length, 64);
  assert.deepEqual(sk.slice(32), hexToBytes(keys.agent.publicKey), "SLH-DSA's secret key ends with its public key");
  const digest = agentConsentDigest('carol', account);
  const sig = hexToBytes(signConsent(keys.agent.secretKey, digest));
  assert.ok(slh_dsa_sha2_128s.verify(sig, hexToBytes(digest), hexToBytes(keys.agent.publicKey), { context: CTX_ERC1271 }));
  assert.ok(agentsPlan(hexToBytes(keys.agent.publicKey), hexToBytes(digest), CTX_ERC1271, sig).steps.length >= 2);
});

test('the kit holds both keys and the registration that names the record key', () => {
  const keys = makeKeys();
  const reg = buildRegistration(draft, owner, keys.record.address as Address);
  const kit = kitOf(keys, reg);
  assert.equal(kit.kind, 'queue-agent-kit/v1');
  assert.equal(kit.label, 'carol');
  assert.equal(kit.registration.queue.recordKey, keys.record.address);
  assert.equal(kit.agent.secretKey, keys.agent.secretKey);
});

test('a guardian is none or a P-256 public key, as AgentAccount checks', async () => {
  const { guardianOf, NO_GUARDIAN } = await import('../lib/create/agent.ts');
  const { p256 } = await import('@noble/curves/nist.js');
  const word = (n: bigint) => `0x${n.toString(16).padStart(64, '0')}` as `0x${string}`;
  const pt = p256.Point.BASE.multiply(123456789n).toAffine();

  assert.deepEqual(guardianOf(undefined), NO_GUARDIAN, 'no guardian sent: none');
  assert.deepEqual(guardianOf({ x: NO_GUARDIAN.x, y: NO_GUARDIAN.y }), NO_GUARDIAN);
  assert.deepEqual(guardianOf({ x: word(pt.x).toUpperCase().replace('0X', '0x'), y: word(pt.y) }), { x: word(pt.x), y: word(pt.y) }, 'a real key, lower-cased');
  assert.equal(guardianOf({ x: word(pt.x), y: word(pt.y + 1n) }), null, 'off the curve');
  assert.equal(guardianOf({ x: word(pt.x), y: NO_GUARDIAN.y }), null, 'half zero');
  assert.equal(guardianOf({ x: '0x12', y: word(pt.y) }), null, 'not 32 bytes');
  assert.equal(guardianOf('nope'), null);
});

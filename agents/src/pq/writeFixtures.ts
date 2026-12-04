// Writes noble-made signatures and their step plans to contract/test/fixtures/noble-slhdsa.json,
// so Foundry can check them in both Solidity verifiers (test/integration/SlhDsaStepVerifierNobleTest.t.sol).
// Seeded and deterministic, so running it again gives the same file.
//
//   cd agents && node src/pq/writeFixtures.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';

import { keygen, sign } from './slhDsa.ts';
import { planSteps } from './stepPlan.ts';

const OUT = new URL('../../../contract/test/fixtures/noble-slhdsa.json', import.meta.url);
const enc = (s: string) => new TextEncoder().encode(s);
const hex = (b: Uint8Array) => '0x' + Buffer.from(b).toString('hex');

const keys = keygen(seed48('queue fixture key')); // fixed 48-byte seed: same key every run
const ctx = enc('queue/v1');

// Shapes the wallet will sign: a short text, a 32-byte hash (what AgentAccount will sign), empty.
const messages = [enc('open channel 1 to llama-70b.alice.queue.eth'), sha256(enc('execute: nonce 0')), new Uint8Array()];

const fixtures = messages.map((message) => {
  const sig = sign(message, keys.secretKey, ctx, { deterministic: true });
  const plan = planSteps(keys.publicKey, message, ctx, sig);
  return {
    pk: hex(keys.publicKey),
    message: hex(message),
    ctx: hex(ctx),
    sig: hex(sig),
    layers: plan.steps.map((s) => s.layers),
    blocks: plan.steps.map((s) => s.blocks),
  };
});

mkdirSync(new URL('.', OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fixtures }, null, 2) + '\n');
for (const f of fixtures) console.log(`message ${f.message.slice(0, 18)}… → steps ${f.layers.join(' + ')} layers, blocks ${f.blocks.join(' + ')}`);
console.log(`wrote ${OUT.pathname}`);

function seed48(label: string): Uint8Array {
  const a = sha256(enc(label + '/a'));
  const b = sha256(enc(label + '/b'));
  return Uint8Array.from([...a, ...b.slice(0, 16)]);
}

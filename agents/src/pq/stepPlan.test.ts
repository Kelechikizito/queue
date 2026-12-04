import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { keygen, sign, verify } from './slhDsa.ts';
import { DEFAULT_MAX_BLOCKS, HEAD_BYTES, LAYER_BYTES, measureWork, planSteps } from './stepPlan.ts';

// The 4 signatures made by Quantum Smart Wallet's Rust signer, the same ones the Solidity tests use.
const VECTORS_SOL = new URL('../../../contract/test/crypto/Vectors.sol', import.meta.url);

type Vector = { pk: Uint8Array; message: Uint8Array; ctx: Uint8Array; sig: Uint8Array };

function readVectors(): Vector[] {
  const src = readFileSync(VECTORS_SOL, 'utf8');
  const field = (body: string, name: string): Uint8Array => {
    const m = body.match(new RegExp(`v\\.${name}\\s*=\\s*hex"([0-9a-fA-F]*)"`));
    if (!m) throw new Error(`no ${name} in vector`);
    return Uint8Array.from(Buffer.from(m[1], 'hex'));
  };
  return src
    .split(/function \w+\(\) internal pure returns \(Vector memory v\)/)
    .slice(1)
    .map((body) => ({
      pk: field(body, 'pk'),
      message: field(body, 'message'),
      ctx: field(body, 'ctx'),
      sig: field(body, 'sig'),
    }));
}

const enc = (s: string) => new TextEncoder().encode(s);

test('noble verifies every Rust-made vector (the two libraries agree)', () => {
  const vectors = readVectors();
  assert.equal(vectors.length, 4, 'expected 4 vectors');
  for (const v of vectors) {
    assert.ok(verify(v.sig, v.message, v.pk, v.ctx), 'noble rejects a valid vector');
  }
});

test('the JS port counts the same SHA-256 work as the Solidity verifier', () => {
  const [v] = readVectors();
  const work = measureWork(v.pk, v.message, v.ctx, v.sig);

  assert.ok(work.valid, 'port rejects a valid signature');
  const total = work.head + work.layers.reduce((a, b) => a + b, 0);
  // Measured from the Foundry trace (checkpoint 2): 4,116 blocks; 1,870 + 2,246 for a 3 + 4 split.
  assert.equal(total, 4_116, 'total blocks differ from the Solidity trace');
  assert.equal(work.head + work.layers.slice(0, 3).reduce((a, b) => a + b, 0), 1_870, 'step 1 differs');
  assert.equal(work.layers.slice(3).reduce((a, b) => a + b, 0), 2_246, 'step 2 differs');
});

test('the JS port rejects a flipped byte, like the contract', () => {
  const [v] = readVectors();
  const bad = v.sig.slice();
  bad[7_800] ^= 0x01;

  assert.equal(measureWork(v.pk, v.message, v.ctx, bad).valid, false, 'tampered signature accepted');
  assert.throws(() => planSteps(v.pk, v.message, v.ctx, bad), /invalid signature/);
});

test('a noble signature plans into steps under the cap that cover the whole signature', () => {
  const keys = keygen();
  const message = enc('open channel 1 to llama-70b.alice.queue.eth');
  const ctx = enc('queue/v1');
  const sig = sign(message, keys.secretKey, ctx);

  const plan = planSteps(keys.publicKey, message, ctx, sig);

  assert.ok(plan.work.valid, 'own signature not valid');
  assert.equal(plan.steps.reduce((n, s) => n + s.layers, 0), 7, 'steps do not cover 7 layers');
  for (const s of plan.steps) assert.ok(s.blocks <= DEFAULT_MAX_BLOCKS, `a step has ${s.blocks} blocks`);
  assert.equal(plan.steps[0].bytes.length, HEAD_BYTES + plan.steps[0].layers * LAYER_BYTES, 'bad head length');
  assert.deepEqual(Buffer.concat(plan.steps.map((s) => s.bytes)), Buffer.from(sig), 'pieces do not rebuild sig');
});

test('a tighter limit makes more steps, never a step over the limit', () => {
  const [v] = readVectors();
  const plan = planSteps(v.pk, v.message, v.ctx, v.sig, 1_200);

  assert.ok(plan.steps.length > 2, 'expected more than 2 steps');
  for (const s of plan.steps) assert.ok(s.blocks <= 1_200, `a step has ${s.blocks} blocks`);
});

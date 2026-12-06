// Copied from agents/src/pq/stepPlan.ts (Vercel builds only frontend/). Keep the two in step: scripts/create.test.mts
// checks they plan the same steps.
//
// Splits an SLH-DSA check into steps that each fit Hedera's per-transaction SHA-256 cap.
//
// Hedera caps the SHA-256 precompile work in one transaction at about 4,000 64-byte blocks
// (documents/checkpoints/checkpoint-2-guide.md §9). One check needs 4,000 to 7,900, depending on the
// message, so SlhDsaStepVerifier runs it in steps: `start` (message hash + FORS + some layers), then
// `resume` (more layers). The work in each layer depends on values only known by running the
// verification, so this file runs it: a line-by-line port of the contract's Yul, counting blocks.

import { sha256 } from '@noble/hashes/sha2.js';

export const LAYERS = 7;
export const HEAD_BYTES = 2_928; // R (16) + FORS (14 trees x 13 nodes x 16)
export const LAYER_BYTES = 704; // 35 WOTS chains + 9 auth nodes, 16 bytes each

/** Hedera's cap is ~4,000 blocks. Staying at 75% leaves room if Hedera retunes its numbers. */
export const DEFAULT_MAX_BLOCKS = 3_000;

export type Work = {
  /** Blocks for the message hash and FORS, both always in the first step. */
  head: number;
  /** Blocks for each of the 7 hypertree layers. */
  layers: number[];
  /** Whether the signature is valid (the port ends with the same root comparison). */
  valid: boolean;
};

export type Step = { layers: number; blocks: number; bytes: Uint8Array };

export type Plan = {
  /** `steps[0]` goes to `start` (its bytes are R + FORS + its layers); the rest go to `resume`. */
  steps: Step[];
  work: Work;
};

/** Blocks SHA-256 processes for `len` input bytes: data + 0x80 + 8-byte length, in 64-byte blocks. */
export function shaBlocks(len: number): number {
  return Math.ceil((len + 9) / 64);
}

/** Runs the contract's verification in JS and counts SHA-256 blocks per part. */
export function measureWork(pk: Uint8Array, message: Uint8Array, ctx: Uint8Array, sig: Uint8Array): Work {
  if (pk.length !== 32) throw new Error('public key must be 32 bytes');
  if (sig.length !== HEAD_BYTES + LAYERS * LAYER_BYTES) throw new Error('signature must be 7,856 bytes');
  if (ctx.length > 255) throw new Error('context longer than 255 bytes');

  let blocks = 0;
  const hash = (data: Uint8Array): Uint8Array => {
    blocks += shaBlocks(data.length);
    return sha256(data);
  };

  // ---- message digest (FIPS 205 H_msg), same as SlhDsaStepVerifier._digest ----
  const pkSeed = pk.subarray(0, 16);
  const pkRoot = pk.subarray(16, 32);
  const r = sig.subarray(0, 16);
  const framed = concat(Uint8Array.of(0, ctx.length), ctx, message);
  const inner = hash(concat(r, pkSeed, pkRoot, framed));
  const digest = toBig(hash(concat(r, pkSeed, inner, new Uint8Array(4))));

  const md = digest >> 88n;
  let tree = (digest >> 32n) & ((1n << 54n) - 1n);
  let leaf = Number((digest >> 16n) & 511n);

  // ---- scratch buffers, laid out exactly like the Yul `b` and `big` ----
  const b = new Uint8Array(86 + 32);
  const big = new Uint8Array(86 + 35 * 16);
  b.set(pkSeed, 0);
  const th = (buf: Uint8Array, len: number): Uint8Array => hash(buf.subarray(0, len)).subarray(0, 16);
  const set32 = (p: number, x: number): void => {
    b[p] = (x >>> 24) & 0xff;
    b[p + 1] = (x >>> 16) & 0xff;
    b[p + 2] = (x >>> 8) & 0xff;
    b[p + 3] = x & 0xff;
  };
  const setTree = (t: bigint): void => {
    for (let k = 0; k < 8; k++) b[65 + k] = Number((t >> BigInt(8 * (7 - k))) & 0xffn);
  };
  const setTypeClear = (ty: number): void => {
    b[73] = ty;
    set32(74, 0);
    set32(78, 0);
    set32(82, 0);
  };
  const blk = (p: number): Uint8Array => sig.subarray(p, p + 16);
  const node2 = (bit: number, cur: Uint8Array, sib: Uint8Array): Uint8Array => {
    b.set(bit === 0 ? cur : sib, 86);
    b.set(bit === 0 ? sib : cur, 102);
    return th(b, 118);
  };

  // ---- FORS (Algorithm 17) ----
  b[64] = 0;
  setTree(tree);
  setTypeClear(3);
  set32(74, leaf);
  for (let i = 0; i < 14; i++) {
    const idx = Number((md >> BigInt(156 - 12 * i)) & 0xfffn);
    const o = 16 + i * 208;
    set32(78, 0);
    set32(82, (i << 12) + idx);
    b.set(blk(o), 86);
    let n = th(b, 102);
    for (let j = 0; j < 12; j++) {
      const j1 = j + 1;
      set32(78, j1);
      set32(82, (i << (11 - j)) + (idx >> j1));
      n = node2((idx >> j) & 1, n, blk(o + j1 * 16));
    }
    big.set(n, 86 + i * 16);
  }
  setTypeClear(4);
  set32(74, leaf);
  big.set(b.subarray(0, 86), 0);
  let node = th(big, 310);
  const head = blocks;

  // ---- hypertree (Algorithms 13, 8, 11) ----
  const layers: number[] = [];
  let off = HEAD_BYTES;
  for (let layer = 0; layer < LAYERS; layer++) {
    const before = blocks;
    if (layer > 0) {
      leaf = Number(tree & 511n);
      tree >>= 9n;
    }
    b[64] = layer;
    setTree(tree);

    setTypeClear(0);
    set32(74, leaf);
    let csum = 0;
    for (let i = 0; i < 35; i++) {
      let dgt: number;
      if (i < 32) {
        dgt = (node[i >> 1] >> (i % 2 === 0 ? 4 : 0)) & 15;
        csum += 15 - dgt;
      } else {
        dgt = ((csum << 4) >> (12 - 4 * (i - 32))) & 15;
      }
      set32(78, i);
      let v = blk(off + i * 16);
      for (let j = dgt; j < 15; j++) {
        set32(82, j);
        b.set(v, 86);
        v = th(b, 102);
      }
      big.set(v, 86 + i * 16);
    }
    setTypeClear(1);
    set32(74, leaf);
    big.set(b.subarray(0, 86), 0);
    let n = th(big, 646);
    setTypeClear(2);
    for (let j = 0; j < 9; j++) {
      const j1 = j + 1;
      set32(78, j1);
      set32(82, leaf >> j1);
      n = node2((leaf >> j) & 1, n, blk(off + (35 + j) * 16));
    }
    node = n;
    off += LAYER_BYTES;
    layers.push(blocks - before);
  }

  return { head, layers, valid: equal(node, pkRoot) };
}

/**
 * Packs layers greedily into steps of at most `maxBlocks` SHA-256 blocks. The first step always
 * carries the message hash and FORS. Throws if the signature is invalid, so a bad signature is
 * never sent to the chain (and paid for).
 */
export function planSteps(
  pk: Uint8Array,
  message: Uint8Array,
  ctx: Uint8Array,
  sig: Uint8Array,
  maxBlocks: number = DEFAULT_MAX_BLOCKS,
): Plan {
  const work = measureWork(pk, message, ctx, sig);
  if (!work.valid) throw new Error('invalid signature: refusing to plan it');

  const sizes: { layers: number; blocks: number }[] = [{ layers: 0, blocks: work.head }];
  for (const w of work.layers) {
    if (w > maxBlocks) throw new Error(`one layer needs ${w} blocks, over the ${maxBlocks} limit`);
    const cur = sizes[sizes.length - 1];
    if (cur.blocks + w <= maxBlocks) {
      cur.layers += 1;
      cur.blocks += w;
    } else {
      sizes.push({ layers: 1, blocks: w });
    }
  }

  let off = 0;
  const steps = sizes.map((s, i) => {
    const len = (i === 0 ? HEAD_BYTES : 0) + s.layers * LAYER_BYTES;
    const step = { ...s, bytes: sig.slice(off, off + len) };
    off += len;
    return step;
  });
  return { steps, work };
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function toBig(bytes: Uint8Array): bigint {
  let x = 0n;
  for (const v of bytes) x = (x << 8n) | BigInt(v);
  return x;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

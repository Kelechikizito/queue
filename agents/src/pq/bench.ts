// Times keygen, signing, verifying and planning, and counts how often a check needs 3 steps.
//
//   cd agents && node src/pq/bench.ts [signatures=30]

import { keygen, sign, verify } from './slhDsa.ts';
import { planSteps } from './stepPlan.ts';

const N = Number(process.argv[2] ?? 30);
const enc = (s: string) => new TextEncoder().encode(s);
const ctx = enc('queue/v1');

const time = <T>(f: () => T): [T, number] => {
  const t = performance.now();
  const out = f();
  return [out, performance.now() - t];
};

const [keys, keygenMs] = time(() => keygen());
const signMs: number[] = [];
const verifyMs: number[] = [];
const planMs: number[] = [];
const stepCounts = new Map<number, number>();
let heaviestStep = 0;
let heaviestCheck = 0;

for (let i = 0; i < N; i++) {
  const message = enc(`voucher ${i}: channel 7, cumulative ${i * 1000}`);
  const [sig, s] = time(() => sign(message, keys.secretKey, ctx));
  const [ok, v] = time(() => verify(sig, message, keys.publicKey, ctx));
  if (!ok) throw new Error('own signature failed');
  const [plan, p] = time(() => planSteps(keys.publicKey, message, ctx, sig));
  signMs.push(s);
  verifyMs.push(v);
  planMs.push(p);
  stepCounts.set(plan.steps.length, (stepCounts.get(plan.steps.length) ?? 0) + 1);
  heaviestStep = Math.max(heaviestStep, ...plan.steps.map((x) => x.blocks));
  heaviestCheck = Math.max(heaviestCheck, plan.work.head + plan.work.layers.reduce((a, b) => a + b, 0));
}

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return `median ${s[Math.floor(s.length / 2)].toFixed(0)} ms, min ${s[0].toFixed(0)}, max ${s[s.length - 1].toFixed(0)}`;
};
console.log(`node ${process.version}, ${N} signatures`);
console.log(`keygen: ${keygenMs.toFixed(0)} ms`);
console.log(`sign:   ${stats(signMs)}`);
console.log(`verify: ${stats(verifyMs)}`);
console.log(`plan:   ${stats(planMs)}`);
console.log(`steps per check: ${[...stepCounts].map(([k, v]) => `${k} steps × ${v}`).join(', ')}`);
console.log(`heaviest step: ${heaviestStep} blocks; heaviest whole check: ${heaviestCheck} blocks`);

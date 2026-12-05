// Writes contract/test/fixtures/noble-account.json: a real SLH-DSA signature over an AgentAccount call,
// built by message.ts, so AgentAccountNobleTest can run it through the real step verifier and execute it.
// Seeded and deterministic.
//
//   cd agents && node src/account/writeAccountFixture.ts

import { writeFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, encodeFunctionData, parseAbi, type Address } from 'viem';

import { keygen, sign } from '../pq/slhDsa.ts';
import { planSteps } from '../pq/stepPlan.ts';
import { CTX_EXECUTE, executeMessage } from './message.ts';

const OUT = new URL('../../../contract/test/fixtures/noble-account.json', import.meta.url);
const enc = (s: string) => new TextEncoder().encode(s);

// Foundry's default chain id, and fixed addresses the test deploys to / pays.
const ACCOUNT: Address = '0x00000000000000000000000000000000000a6e17';
const TARGET: Address = '0x00000000000000000000000000000000000005dc';
const BOB: Address = '0x0000000000000000000000000000000000000b0b';

const keys = keygen(Uint8Array.from([...sha256(enc('queue account key/a')), ...sha256(enc('queue account key/b')).slice(0, 16)]));

const calls = [
  // 1. send 1 HBAR (1e8 tinybars) with the call: the policy holds any HBAR
  { chainId: 31337n, account: ACCOUNT, nonce: 0n, target: TARGET, value: 100_000_000n, data: '0x' as const },
  // 2. a USDC transfer of 2 USDC to bob, nonce 1 (the test makes TARGET the account's USDC). Within policy, so it
  //    runs; call 1 sends HBAR, which the policy holds.
  {
    chainId: 31337n,
    account: ACCOUNT,
    nonce: 1n,
    target: TARGET,
    value: 0n,
    data: encodeFunctionData({ abi: parseAbi(['function transfer(address,uint256) returns (bool)']), args: [BOB, 2_000_000n] }),
  },
];

const fixtures = calls.map((call) => {
  const message = executeMessage(call);
  const sig = sign(message, keys.secretKey, CTX_EXECUTE, { deterministic: true });
  const plan = planSteps(keys.publicKey, message, CTX_EXECUTE, sig);
  return {
    nonce: Number(call.nonce),
    value: Number(call.value),
    data: call.data,
    message: bytesToHex(message),
    sig: bytesToHex(sig),
    layers: plan.steps.map((s) => s.layers),
  };
});

writeFileSync(
  OUT,
  JSON.stringify({ pk: bytesToHex(keys.publicKey), account: ACCOUNT, target: TARGET, bob: BOB, ctx: bytesToHex(CTX_EXECUTE), calls: fixtures }, null, 2) + '\n',
);
for (const f of fixtures) console.log(`nonce ${f.nonce}: message ${f.message.slice(0, 14)}…, steps ${f.layers.join(' + ')}`);
console.log(`wrote ${OUT.pathname}`);

// Writes contract/test/fixtures/noble-lifecycle.json for AgentLifecycleTest: alice's seeded SLH-DSA key, and a
// real signature over "send 2 USDC to bob" from the account the factory will create for her.
// The account, USDC and bob addresses come from the test (it prints them if they differ). Deterministic.
//
//   cd agents && node src/account/writeLifecycleFixture.ts <account> <usdc> <bob>

import { writeFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, encodeFunctionData, erc20Abi, getAddress } from 'viem';

import { keygen, sign } from '../pq/slhDsa.ts';
import { planSteps } from '../pq/stepPlan.ts';
import { CTX_EXECUTE, executeMessage } from './message.ts';

const OUT = new URL('../../../contract/test/fixtures/noble-lifecycle.json', import.meta.url);
const enc = (s: string) => new TextEncoder().encode(s);
const ZERO = '0x0000000000000000000000000000000000000000';

const [account, usdc, bob] = process.argv.slice(2).map((a) => getAddress(a ?? ZERO));
const keys = keygen(Uint8Array.from([...sha256(enc('queue lifecycle key/a')), ...sha256(enc('queue lifecycle key/b')).slice(0, 16)]));

const call = {
  chainId: 31337n,
  account: account ?? ZERO,
  nonce: 0n,
  target: usdc ?? ZERO,
  value: 0n,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [bob ?? ZERO, 2_000_000n] }),
};
const message = executeMessage(call);
const sig = sign(message, keys.secretKey, CTX_EXECUTE, { deterministic: true });
const plan = planSteps(keys.publicKey, message, CTX_EXECUTE, sig);

writeFileSync(
  OUT,
  JSON.stringify(
    {
      pk: bytesToHex(keys.publicKey),
      account: call.account,
      target: call.target,
      data: call.data,
      message: bytesToHex(message),
      sig: bytesToHex(sig),
      layers: plan.steps.map((s) => s.layers),
    },
    null,
    2,
  ) + '\n',
);
console.log(`account ${call.account}, steps ${plan.steps.map((s) => s.layers).join(' + ')}; wrote ${OUT.pathname}`);

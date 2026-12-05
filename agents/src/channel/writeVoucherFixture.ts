// Writes contract/test/fixtures/noble-voucher.json for ChannelVoucherNobleTest: a buyer's seeded SLH-DSA key and a
// real signature (CTX_ERC1271) over the voucher "channel 1, llama-70b.alice.queue.eth, 3 USDC" for the escrow the
// test deploys. The escrow address comes from the test (it prints it if it differs). Deterministic.
//
//   cd agents && node src/channel/writeVoucherFixture.ts <escrow>

import { writeFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, getAddress, hexToBytes, namehash } from 'viem';

import { CTX_ERC1271 } from '../account/message.ts';
import { keygen, sign } from '../pq/slhDsa.ts';
import { planSteps } from '../pq/stepPlan.ts';
import { voucherDigest } from './voucher.ts';

const OUT = new URL('../../../contract/test/fixtures/noble-voucher.json', import.meta.url);
const enc = (s: string) => new TextEncoder().encode(s);

const escrow = getAddress(process.argv[2] ?? '0x0000000000000000000000000000000000000000');
const keys = keygen(Uint8Array.from([...sha256(enc('queue voucher key/a')), ...sha256(enc('queue voucher key/b')).slice(0, 16)]));

const voucher = { channelId: 1n, serviceNode: namehash('llama-70b.alice.queue.eth'), cumulativeAmount: 3_000_000n };
const digest = voucherDigest(31337n, escrow, voucher);
const message = hexToBytes(digest);
const sig = sign(message, keys.secretKey, CTX_ERC1271, { deterministic: true });
const plan = planSteps(keys.publicKey, message, CTX_ERC1271, sig);

writeFileSync(
  OUT,
  JSON.stringify(
    {
      pk: bytesToHex(keys.publicKey),
      escrow,
      channelId: Number(voucher.channelId),
      serviceNode: voucher.serviceNode,
      cumulativeAmount: Number(voucher.cumulativeAmount),
      digest,
      sig: bytesToHex(sig),
      layers: plan.steps.map((s) => s.layers),
    },
    null,
    2,
  ) + '\n',
);
console.log(`escrow ${escrow}, steps ${plan.steps.map((s) => s.layers).join(' + ')}; wrote ${OUT.pathname}`);

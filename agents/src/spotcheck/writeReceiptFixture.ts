// Writes contract/test/fixtures/noble-receipt.json for SpotCheckSlashTest: a dishonest provider's seeded SLH-DSA key
// and its real receipt signature (CTX_RECEIPT, as provider/receipt.ts signs every answer) for a made-up answer, on
// channel 1 of the escrow the test deploys. Deterministic.
//
//   cd agents && node src/spotcheck/writeReceiptFixture.ts <escrow>

import { writeFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, getAddress, hexToBytes, namehash } from 'viem';

import { keygen, sign } from '../pq/slhDsa.ts';
import { planSteps } from '../pq/stepPlan.ts';
import { CTX_RECEIPT, receiptDigest, textHash, type Receipt } from '../provider/receipt.ts';

const OUT = new URL('../../../contract/test/fixtures/noble-receipt.json', import.meta.url);
const enc = (s: string) => new TextEncoder().encode(s);

const escrow = getAddress(process.argv[2] ?? '0x0000000000000000000000000000000000000000');
const keys = keygen(Uint8Array.from([...sha256(enc('queue carol key/a')), ...sha256(enc('queue carol key/b')).slice(0, 16)]));

const receipt: Receipt = {
  channelId: 1n,
  serviceNode: namehash('llama-70b.carol.queue.eth'),
  requestHash: textHash('{"model":"llama3.3:70b","messages":[{"role":"user","content":"What is 2 + 2?"}]}'),
  outputHash: textHash('5'),
  modelHash: textHash('llama3.3:70b'),
  cumulativeAmount: 2_000_000n,
};
const digest = receiptDigest(31337n, escrow, receipt);
const message = hexToBytes(digest);
const sig = sign(message, keys.secretKey, CTX_RECEIPT, { deterministic: true });
const plan = planSteps(keys.publicKey, message, CTX_RECEIPT, sig);

writeFileSync(
  OUT,
  JSON.stringify(
    {
      pk: bytesToHex(keys.publicKey),
      escrow,
      channelId: Number(receipt.channelId),
      serviceNode: receipt.serviceNode,
      requestHash: receipt.requestHash,
      outputHash: receipt.outputHash,
      truthHash: textHash('4'),
      modelHash: receipt.modelHash,
      cumulativeAmount: Number(receipt.cumulativeAmount),
      digest,
      sig: bytesToHex(sig),
      layers: plan.steps.map((s) => s.layers),
    },
    null,
    2,
  ) + '\n',
);
console.log(`escrow ${escrow}, steps ${plan.steps.map((s) => s.layers).join(' + ')}; wrote ${OUT.pathname}`);

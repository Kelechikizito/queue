// Writes contract/test/fixtures/noble-consent.json for ConsentFixtureTest: an operator's seeded SLH-DSA key and its
// real ENSIP-28 consent signature (CTX_ERC1271, as operator/consent.ts signs it) for alice.queue.eth listing the
// account the test's factory will create. Deterministic.
//
//   cd agents && node src/operator/writeConsentFixture.ts <account>

import { writeFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, getAddress, hexToBytes } from 'viem';

import { CTX_ERC1271 } from '../account/message.ts';
import { consentDigest, CONSENT_EXPIRES_AT, consentMessageKey } from '../ens/consent.ts';
import { keygen, sign } from '../pq/slhDsa.ts';
import { planSteps } from '../pq/stepPlan.ts';

const OUT = new URL('../../../contract/test/fixtures/noble-consent.json', import.meta.url);
const enc = (s: string) => new TextEncoder().encode(s);
const NAME = 'alice.queue.eth';

const account = getAddress(process.argv[2] ?? '0x0000000000000000000000000000000000000000');
const keys = keygen(Uint8Array.from([...sha256(enc('queue consent key/a')), ...sha256(enc('queue consent key/b')).slice(0, 16)]));
const pk = bytesToHex(keys.publicKey);

const digest = consentDigest(NAME, account);
const message = hexToBytes(digest);
const sig = sign(message, keys.secretKey, CTX_ERC1271, { deterministic: true });
const plan = planSteps(keys.publicKey, message, CTX_ERC1271, sig);

writeFileSync(
  OUT,
  JSON.stringify(
    {
      pk,
      name: NAME,
      account,
      expiresAt: Number(CONSENT_EXPIRES_AT),
      digest,
      messageKey: consentMessageKey(pk, digest),
      sig: bytesToHex(sig),
      layers: plan.steps.map((s) => s.layers),
    },
    null,
    2,
  ) + '\n',
);
console.log(`account ${account}, steps ${plan.steps.map((s) => s.layers).join(' + ')}; wrote ${OUT.pathname}`);

// Writes contract/test/fixtures/passkey-browser.json: passkey assertions shaped exactly like a browser's (Chrome's
// clientDataJSON, user presence + verification set), made with a software P-256 key, then packed by the app's own
// lib/passkey/pack.ts. PasskeyFixtureTest.t.sol hands them to the real AgentAccount: if it accepts them, the app
// packs real passkeys the way the contract reads them.
//
//   cd frontend && node scripts/writePasskeyFixture.mts

import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

import { p256 } from '@noble/curves/nist.js';
import { encodeAbiParameters, keccak256, toBytes, type Address, type Hex } from 'viem';

import { base64url, packAssertion, spkiToXY } from '../lib/passkey/pack.ts';

const sha256 = (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
const N = p256.Point.CURVE().n;

const CHAIN_ID = 296n;
/** Where the test deploys the account: the challenge pins this address. */
const ACCOUNT: Address = '0x00000000000000000000000000000000000a11ce';
const OP_FREEZE = keccak256(toBytes('queue/agent-account/freeze/v1'));
const OP_TIGHTEN = keccak256(toBytes('queue/agent-account/tighten/v1'));

/** AgentAccount.passkeyChallenge, rebuilt. */
const challengeOf = (op: Hex, subject: Hex, nonce: bigint) =>
  keccak256(
    encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }],
      [CHAIN_ID, ACCOUNT, op, subject, nonce],
    ),
  );

const secretKey = sha256(toBytes('queue passkey fixture'));
const publicKey = p256.getPublicKey(secretKey, false);
// The SPKI form a browser's getPublicKey() returns: a fixed 26-byte header, then the uncompressed point.
const SPKI_HEADER = Uint8Array.from(Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'));
const spki = new Uint8Array([...SPKI_HEADER, ...publicKey]);
const guardian = spkiToXY(spki);

/** What navigator.credentials.get returns, signed by the software key. `highS` forces the high-s form. */
function assertion(challenge: Hex, highS: boolean) {
  const rpIdHash = sha256(toBytes('localhost'));
  const authenticatorData = new Uint8Array([...rpIdHash, 0x05, 0, 0, 0, 0]);
  const clientDataJSON = toBytes(
    `{"type":"webauthn.get","challenge":"${base64url(toBytes(challenge))}","origin":"http://localhost:3000","crossOrigin":false,"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"}`,
  );
  const message = new Uint8Array([...authenticatorData, ...sha256(clientDataJSON)]);
  for (;;) {
    const sig = p256.Signature.fromBytes(p256.sign(message, secretKey, { lowS: false, extraEntropy: true, format: 'compact' }), 'compact');
    if ((sig.s > N / 2n) !== highS) continue;
    return { authenticatorData, clientDataJSON, signature: sig.toBytes('der') };
  }
}

const policy = { maxChannel: 2_000_000n, dailyLimit: 5_000_000n, maxApproval: 1_000_000n };
const policySubject = keccak256(
  encodeAbiParameters([{ type: 'uint64' }, { type: 'uint64' }, { type: 'uint64' }], [policy.maxChannel, policy.dailyLimit, policy.maxApproval]),
);

// Nonce 0: tighten, with a high-s signature (pack.ts must lower it). Nonce 1: freeze.
const tightenChallenge = challengeOf(OP_TIGHTEN, policySubject, 0n);
const tighten = packAssertion({ challenge: tightenChallenge, ...assertion(tightenChallenge, true) });
const freezeChallenge = challengeOf(OP_FREEZE, `0x${'00'.repeat(32)}`, 1n);
const freeze = packAssertion({ challenge: freezeChallenge, ...assertion(freezeChallenge, false) });

const out = (a: typeof tighten) => ({ ...a, challengeIndex: Number(a.challengeIndex), typeIndex: Number(a.typeIndex) });
const fixture = {
  account: ACCOUNT,
  guardianX: guardian.x,
  guardianY: guardian.y,
  policy: { maxChannel: Number(policy.maxChannel), dailyLimit: Number(policy.dailyLimit), maxApproval: Number(policy.maxApproval) },
  tightenChallenge,
  tighten: out(tighten),
  freezeChallenge,
  freeze: out(freeze),
};
const file = new URL('../../contract/test/fixtures/passkey-browser.json', import.meta.url);
writeFileSync(file, JSON.stringify(fixture, null, 2) + '\n');
console.log(`wrote ${file.pathname}`);

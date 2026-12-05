// The passkey packing, without a browser: a software P-256 key makes browser-shaped assertions.
// The contract side is PasskeyFixtureTest.t.sol.   cd frontend && pnpm test

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { p256 } from '@noble/curves/nist.js';
import { keccak256, toBytes, type Hex } from 'viem';

import { base64url, derToRS, packAssertion, spkiToXY } from '../lib/passkey/pack.ts';

const sha256 = (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
const N = p256.Point.CURVE().n;
const sk = sha256(toBytes('pack test'));
const challenge = keccak256(toBytes('a challenge')) as Hex;

function assertion(opts: { challenge?: Hex; type?: string; flags?: number } = {}) {
  const authenticatorData = new Uint8Array([...sha256(toBytes('localhost')), opts.flags ?? 0x05, 0, 0, 0, 1]);
  const clientDataJSON = toBytes(
    `{"type":"${opts.type ?? 'webauthn.get'}","challenge":"${base64url(toBytes(opts.challenge ?? challenge))}","origin":"http://localhost:3000","crossOrigin":false}`,
  );
  const signature = p256.sign(new Uint8Array([...authenticatorData, ...sha256(clientDataJSON)]), sk, { format: 'der', lowS: false });
  return { challenge, authenticatorData, clientDataJSON, signature };
}

test('packs a browser assertion into a signature P256 verifies', () => {
  const a = assertion();
  const packed = packAssertion(a);
  assert.equal(packed.typeIndex, 1n);
  assert.equal(packed.challengeIndex, 23n);
  const sig = new p256.Signature(BigInt(packed.r), BigInt(packed.s));
  const msg = new Uint8Array([...a.authenticatorData, ...sha256(a.clientDataJSON)]);
  assert.ok(p256.verify(sig.toBytes('compact'), msg, p256.getPublicKey(sk), { lowS: true }));
});

test('always gives the low-s form', () => {
  for (let i = 0; i < 20; i++) {
    const { s } = derToRS(p256.sign(toBytes(`m${i}`), sk, { format: 'der', lowS: false, extraEntropy: true }));
    assert.ok(BigInt(s) <= N / 2n);
  }
});

test('refuses a signature over another challenge', () => {
  assert.throws(() => packAssertion({ ...assertion({ challenge: keccak256(toBytes('other')) }), challenge }), /different challenge/);
});

test('refuses a sign-up response', () => {
  assert.throws(() => packAssertion(assertion({ type: 'webauthn.create' })), /sign-in/);
});

test('refuses an assertion without user verification', () => {
  assert.throws(() => packAssertion(assertion({ flags: 0x01 })), /verify you/);
});

test('reads (x, y) from a browser SPKI key', () => {
  const pub = p256.getPublicKey(sk, false);
  const spki = new Uint8Array([...Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), ...pub]);
  const { x, y } = spkiToXY(spki);
  assert.equal(x, `0x${Buffer.from(pub.subarray(1, 33)).toString('hex')}`);
  assert.equal(y, `0x${Buffer.from(pub.subarray(33)).toString('hex')}`);
  assert.throws(() => spkiToXY(spki.subarray(1)), /P-256/);
});

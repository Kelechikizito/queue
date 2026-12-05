// The spot-checker accuses a provider only when a re-run proves the signed output wrong.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Hex } from 'viem';

import { buildRequest } from '../provider/ollama.ts';
import { textHash } from '../provider/receipt.ts';
import { verdict, type Evidence } from './check.ts';

const MODEL: Hex = '0x' + 'ab'.repeat(32) as Hex;

function evidence(output: string, signedOutput = output): Evidence {
  const { request } = buildRequest('llama3.2:3b', { messages: [{ role: 'user', content: 'What is 2 + 2?' }] });
  return {
    service: 'llama-3b.carol.queue.eth',
    account: '0x00000000000000000000000000000000000ca401',
    request,
    output,
    receipt: {
      channelId: 1n,
      serviceNode: ('0x' + '11'.repeat(32)) as Hex,
      requestHash: textHash(JSON.stringify(request)),
      outputHash: textHash(signedOutput),
      modelHash: MODEL,
      cumulativeAmount: 10_000n,
    },
    digest: '0x',
    signature: '',
  };
}

test('the same answer as the re-run is honest', () => {
  assert.deepEqual(verdict(evidence('4'), MODEL, ['4', '4']), { kind: 'honest' });
});

test('a signed answer the re-run does not give is a lie, with both hashes', () => {
  assert.deepEqual(verdict(evidence('5'), MODEL, ['4', '4']), { kind: 'lie', claimed: textHash('5'), checked: textHash('4') });
});

test('the signed output is what counts, not what was shown', () => {
  // The provider showed "4" but signed "5": the receipt is the lie on record.
  assert.equal(verdict(evidence('4', '5'), MODEL, ['4', '4']).kind, 'lie');
});

test('no accusation when the trusted node disagrees with itself', () => {
  assert.equal(verdict(evidence('5'), MODEL, ['4', '4 ']).kind, 'uncheckable');
});

test('no accusation without the same model build, or for a request that is not deterministic', () => {
  assert.equal(verdict(evidence('5'), undefined, ['4', '4']).kind, 'uncheckable');
  assert.equal(verdict(evidence('5'), ('0x' + 'cd'.repeat(32)) as Hex, ['4', '4']).kind, 'uncheckable');
  const e = evidence('5');
  (e.request.options as { temperature: number }).temperature = 0.7;
  e.receipt.requestHash = textHash(JSON.stringify(e.request));
  assert.equal(verdict(e, MODEL, ['4', '4']).kind, 'uncheckable');
});

test('no accusation when the receipt covers another request', () => {
  const e = evidence('5');
  e.receipt.requestHash = textHash('something else');
  assert.deepEqual(verdict(e, MODEL, ['4', '4']), { kind: 'uncheckable', reason: 'the receipt is for another request' });
});

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeFunctionData } from 'viem';

import { dnsEncode, ensip25Key, erc7930, operatorRecords, parseErc7930List, paymentPreference, resolverAbi, serviceRecords } from './records.ts';
import { isLabel, parseAgentUri, REGISTRATION_TYPE, toDataUri, validate, type Registration } from './registration.ts';

const reg: Registration = {
  type: REGISTRATION_TYPE,
  name: 'alice',
  description: 'Open models, paid per call.',
  services: [{ name: 'ENS', endpoint: 'alice.queue.eth' }],
  active: true,
  queue: {
    label: 'alice',
    ensOwner: '0xdbc29e79b2b3b62c015ab598d0bb86681313d90f',
    recordKey: '0x000000000000000000000000000000000000ce11',
    services: [{ label: 'llama-70b', context: 'Llama 3.3 70B', x402: 'http://localhost:4021/x402', price: '0.002 USDC / 1k tokens' }],
  },
};

test('dnsEncode matches the Solidity tests (herit.eth)', () => {
  assert.equal(dnsEncode('herit.eth'), '0x0568657269740365746800');
});

test('ERC-7930 matches ARCHITECTURE §6.4', () => {
  assert.equal(erc7930(296n), '0x0001000002012800');
  assert.equal(
    erc7930(296n, '0x8004A818BFB912233c491871b3d84c89A494BD9e'),
    '0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e',
  );
  assert.equal(
    ensip25Key('0x8004A818BFB912233c491871b3d84c89A494BD9e', 271n),
    'agent-registration[0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e][271]',
  );
});

test('a registration survives the data: URI round trip, with checksummed addresses', () => {
  const back = parseAgentUri(toDataUri(reg));
  assert.equal(back.queue.ensOwner, '0xDBC29E79b2B3b62C015AB598D0bb86681313d90F');
  assert.deepEqual(back.queue.services, reg.queue.services);
});

test('the Namer refuses bad labels, duplicates and web URIs', () => {
  for (const bad of ['Alice', '-alice', 'alice-', 'al.ice', '', 'a'.repeat(64)]) assert.equal(isLabel(bad), false, bad);
  assert.equal(isLabel('llama-70b'), true);
  const twice = { ...reg, queue: { ...reg.queue, services: [reg.queue.services[0], reg.queue.services[0]] } };
  assert.throws(() => validate(twice), /twice/);
  assert.throws(() => parseAgentUri('https://example.com/alice.json'), /data: URI/);
});

test('records are only the setters QueueRegistrar accepts, on the right name', () => {
  const calls = [
    ...operatorRecords('alice.queue.eth', reg, '0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757', 271n, '0xcec4'),
    ...serviceRecords('llama-70b.alice.queue.eth', reg.queue.services[0], '0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757', '0x15e7eaEa79ae38f93A2F869ED3811BCAd1aC0723', 1n),
  ];
  for (const data of calls) {
    const { functionName, args } = decodeFunctionData({ abi: resolverAbi, data });
    assert.ok(['setText', 'setAddress', 'setData'].includes(functionName));
    assert.ok([dnsEncode('alice.queue.eth'), dnsEncode('llama-70b.alice.queue.eth')].includes(args[0] as `0x${string}`));
  }
  assert.equal(calls.length, 7 + 6);
});

test('ENSIP-31: both names prefer USDC on Hedera testnet, as one ERC-7930 entry that parses back', () => {
  const calls = [
    ...operatorRecords('alice.queue.eth', reg, '0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757', 271n, '0xcec4'),
    ...serviceRecords('llama-70b.alice.queue.eth', reg.queue.services[0], '0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757', '0x15e7eaEa79ae38f93A2F869ED3811BCAd1aC0723', 1n),
  ].map((data) => decodeFunctionData({ abi: resolverAbi, data })).filter((c) => c.args[1] === 'payment-preference');
  assert.equal(calls.length, 2);
  // version 1, EVM, chain 296 (0x0128, 2 bytes), 20-byte USDC address
  assert.equal(paymentPreference(), '0x00010000020128140000000000000000000000000000000000068cda');
  assert.deepEqual(parseErc7930List(paymentPreference()), [{ chainType: 0, chainRef: 296n, address: '0x0000000000000000000000000000000000068cda' }]);
  // The spec's own example: USDC on Ethereum, USDC on Base, native ETH.
  const spec = '0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb480001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda0291300010000010100';
  assert.deepEqual(parseErc7930List(spec)!.map((e) => [e.chainRef, e.address]), [
    [1n, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'], [8453n, '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'], [1n, '0x'],
  ]);
  assert.equal(parseErc7930List('0x0001000001'), null);
});

test('a service with an HCS topic gets a queue.hcs-topic record; a bad topic id is refused', () => {
  const svc = { ...reg.queue.services[0], hcsTopic: '0.0.7012345' };
  const calls = serviceRecords('llama-70b.alice.queue.eth', svc, '0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757', '0x15e7eaEa79ae38f93A2F869ED3811BCAd1aC0723', 1n);
  const topic = calls.map((data) => decodeFunctionData({ abi: resolverAbi, data })).find((c) => c.args[1] === 'queue.hcs-topic');
  assert.equal(topic?.args[2], '0.0.7012345');
  const bad = { ...reg, queue: { ...reg.queue, services: [{ ...svc, hcsTopic: '7012345' }] } };
  assert.throws(() => validate(bad), /hcsTopic/);
});

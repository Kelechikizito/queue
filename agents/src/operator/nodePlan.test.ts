// `make node`'s plan: which port the provider listens on and whether ngrok forwards to it, from the x402 address
// fixed in the registration when the agent was created on /create.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validate, type ServiceSpec } from '../namer/registration.ts';
import { DEFAULT_PORT, planNode } from './nodePlan.ts';

const reg = (...services: ServiceSpec[]) =>
  validate({
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: 'carol',
    description: 'test',
    services: [{ name: 'ENS', endpoint: 'carol.queue.eth' }],
    active: true,
    queue: { label: 'carol', ensOwner: '0xDBC29E79b2B3b62C015AB598D0bb86681313d90F', recordKey: '0x3574F878E8f0FB230aFcf0d6EEc2D92931359Cc3', services },
  });

const chat = (x402: string): ServiceSpec => ({ label: 'chat', context: 'c', x402, model: 'llama3.2:3b', price: '0.002 USDC / 1k tokens' });

test('a localhost address listens on its own port, with no tunnel', () => {
  const p = planNode(reg(chat('http://localhost:4024/x402')));
  assert.deepEqual(p, { label: 'carol', service: 'chat', model: 'llama3.2:3b', port: 4024, url: 'http://localhost:4024/x402', local: true });
});

test('an ngrok domain listens on PORT (or the default) and ngrok forwards the domain to it', () => {
  const free = planNode(reg(chat('https://carol-a1.ngrok-free.app/x402')));
  assert.equal(free.port, DEFAULT_PORT);
  assert.equal(free.ngrok, 'carol-a1.ngrok-free.app');
  assert.equal(free.local, false);
  assert.equal(planNode(reg(chat('https://cross-unknown-saffron.ngrok-free.dev/x402')), undefined, '4031').port, 4031);
  assert.equal(planNode(reg(chat('https://carol.ngrok.app/x402'))).ngrok, 'carol.ngrok.app');
});

test('another public address gets no tunnel: the operator forwards it', () => {
  const p = planNode(reg(chat('https://carol.example.com/x402')));
  assert.equal(p.ngrok, undefined);
  assert.equal(p.local, false);
  assert.equal(planNode(reg(chat('https://ngrok-free.app.example.com/x402'))).ngrok, undefined, 'only a real ngrok domain');
});

test('the service is picked by name, else the first; an unknown one is refused', () => {
  const two = reg(chat('http://localhost:4024/x402'), { label: 'research', context: 'r', x402: 'http://localhost:4025/x402' });
  assert.equal(planNode(two).service, 'chat');
  assert.equal(planNode(two, 'research').port, 4025);
  assert.equal(planNode(two, 'research').model, undefined);
  assert.throws(() => planNode(two, 'nope'), /no service called nope \(it lists: chat, research\)/);
  assert.throws(() => planNode(reg()), /lists no services/);
});

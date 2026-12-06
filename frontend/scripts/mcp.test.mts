// The MCP protocol layer, with stand-in tools: no network, no wallet.   cd frontend && pnpm test

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleMessage, SUPPORTED_VERSIONS, type Tool } from '../lib/mcp/protocol.ts';

const echo: Tool = {
  name: 'echo',
  title: 'Echo',
  description: 'Says it back',
  inputSchema: { type: 'object', properties: { say: { type: 'string' } }, required: ['say'] },
  run: async (args) => ({ text: String(args.say), data: { said: args.say } }),
};
const broken: Tool = { ...echo, name: 'broken', run: async () => { throw new Error('provider offline'); } };
const tools = [echo, broken];
const call = (body: unknown, version: string | null = '2025-06-18') => handleMessage(body, version, tools, 'hello');
const result = (r: { body?: unknown }) => (r.body as { result: Record<string, unknown> }).result;

test('initialize agrees on the version the client asked for, if supported', async () => {
  const r = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }, null);
  assert.equal(r.status, 200);
  assert.equal(result(r).protocolVersion, '2025-06-18');
  assert.deepEqual(result(r).capabilities, { tools: { listChanged: false } });
  assert.equal(result(r).instructions, 'hello');
});

test('initialize offers its newest version when the client asks for an unknown one', async () => {
  const r = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2099-01-01' } }, '2099-01-01');
  assert.equal(result(r).protocolVersion, SUPPORTED_VERSIONS[0]);
});

test('a notification gets 202 and no body', async () => {
  const r = await call({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(r.status, 202);
  assert.equal(r.body, undefined);
});

test('tools/list shows each tool without its code', async () => {
  const listed = result(await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).tools as Record<string, unknown>[];
  assert.deepEqual(listed.map((t) => t.name), ['echo', 'broken']);
  assert.equal(listed[0].run, undefined);
  assert.deepEqual(listed[0].inputSchema, echo.inputSchema);
});

test('tools/call returns the text and the structured result', async () => {
  const r = result(await call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { say: 'hi' } } }));
  assert.deepEqual(r.content, [{ type: 'text', text: 'hi' }]);
  assert.deepEqual(r.structuredContent, { said: 'hi' });
  assert.equal(r.isError, false);
});

test('a tool that throws becomes a result with isError, so the AI can read why', async () => {
  const r = await call({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'broken', arguments: {} } });
  assert.equal(r.status, 200);
  assert.deepEqual(result(r).content, [{ type: 'text', text: 'provider offline' }]);
  assert.equal(result(r).isError, true);
});

test('a long library error is cut to its reason', async () => {
  const noisy: Tool = { ...echo, name: 'noisy', run: async () => { throw Object.assign(new Error('HTTP request failed.\n\nStatus: 429\nURL: …'), { shortMessage: 'HTTP request failed.' }); } };
  const plain: Tool = { ...echo, name: 'plain', run: async () => { throw new Error('first line\nsecond line'); } };
  const run = async (name: string) =>
    (result(await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } }, null, [noisy, plain], '')).content as { text: string }[])[0].text;
  assert.equal(await run('noisy'), 'HTTP request failed.');
  assert.equal(await run('plain'), 'first line');
});

test('an unknown tool and an unknown method are JSON-RPC errors', async () => {
  const tool = (await call({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope' } })).body as { error: { code: number } };
  assert.equal(tool.error.code, -32602);
  const method = (await call({ jsonrpc: '2.0', id: 6, method: 'resources/list' })).body as { error: { code: number } };
  assert.equal(method.error.code, -32601);
});

test('an unsupported version header is refused with the versions this server speaks', async () => {
  const r = await call({ jsonrpc: '2.0', id: 7, method: 'tools/list' }, '2026-07-28');
  assert.equal(r.status, 400);
  const e = (r.body as { error: { code: number; data: { supported: string[] } } }).error;
  assert.equal(e.code, -32022);
  assert.deepEqual(e.data.supported, [...SUPPORTED_VERSIONS]);
});

test('server/discover lists the supported versions', async () => {
  const r = result(await call({ jsonrpc: '2.0', id: 8, method: 'server/discover' }));
  assert.deepEqual(r.supportedVersions, [...SUPPORTED_VERSIONS]);
});

test('garbage is a 400', async () => {
  assert.equal((await call(undefined)).status, 400);
  assert.equal((await call([1, 2])).status, 400);
  assert.equal((await call({ id: 1, method: 'ping' })).status, 400);
});

test('ping answers {}', async () => {
  assert.deepEqual(result(await call({ jsonrpc: '2.0', id: 9, method: 'ping' })), {});
});

// Installs an agent kit made on the website's /create page (checkpoint 22b): the agent's SLH-DSA key pair, its
// record key and its registration file, where `node src/keys.ts <agent>` and a hand-written file would put them.
// After this, `make provider AGENT=<agent> SERVICE=<service>` serves it. Existing files are never overwritten.
//
//   cd agents && node src/operator/importKit.ts ~/Downloads/queue-agent-carol.json

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { bytesToHex, getAddress, hexToBytes, isHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { validate } from '../namer/registration.ts';
import { PK_BYTES, SK_BYTES } from '../pq/slhDsa.ts';

const path = process.argv[2];
if (!path) throw new Error('usage: node src/operator/importKit.ts <queue-agent-….json>');
const kit = JSON.parse(readFileSync(path, 'utf8'));
if (kit?.kind !== 'queue-agent-kit/v1') throw new Error(`${path} is not a Queue agent kit`);

const reg = validate(kit.registration);
const label = reg.queue.label;
if (kit.label !== label) throw new Error(`the kit is for ${kit.label} but its registration names ${label}`);

const { publicKey, secretKey } = kit.agent ?? {};
if (!isHex(publicKey) || hexToBytes(publicKey).length !== PK_BYTES) throw new Error('the agent public key must be 32 bytes');
if (!isHex(secretKey) || hexToBytes(secretKey).length !== SK_BYTES) throw new Error('the agent secret key must be 64 bytes');
// SLH-DSA's secret key ends with its public key: a kit whose halves don't match would sign for nobody.
if (bytesToHex(hexToBytes(secretKey).slice(32)) !== publicKey.toLowerCase()) throw new Error("the agent's secret and public keys don't match");

const record = privateKeyToAccount(kit.record?.privateKey);
if (getAddress(record.address) !== reg.queue.recordKey) throw new Error("the record key doesn't match the registration's recordKey");

const keys = new URL('../../.keys/', import.meta.url);
const registrations = new URL('../../registrations/', import.meta.url);
mkdirSync(keys, { recursive: true, mode: 0o700 });

const files: [URL, unknown, number][] = [
  [new URL(`${label}.json`, keys), { publicKey: publicKey.toLowerCase(), secretKey: secretKey.toLowerCase() }, 0o600],
  [new URL(`${label}-record.json`, keys), { privateKey: kit.record.privateKey, address: record.address }, 0o600],
  [new URL(`${label}.json`, registrations), reg, 0o644],
];
const clash = files.find(([f]) => existsSync(f));
if (clash) throw new Error(`${clash[0].pathname} already exists: not overwriting it`);
for (const [f, value, mode] of files) {
  writeFileSync(f, JSON.stringify(value, null, 2) + '\n', { mode });
  console.log(`wrote ${f.pathname}`);
}

// The provider reads Hedera through the relayer key's client; a fresh clone has none yet (keys.ts makes the same).
const relayer = new URL('relayer.json', keys);
if (!existsSync(relayer)) {
  const privateKey = generatePrivateKey();
  writeFileSync(relayer, JSON.stringify({ privateKey, address: privateKeyToAccount(privateKey).address }, null, 2) + '\n', { mode: 0o600 });
  console.log(`wrote ${relayer.pathname} (a gas key for this machine: fund it to close channels)`);
}
console.log(`${label} is ready: make provider AGENT=${label} SERVICE=${reg.queue.services[0]?.label ?? '<service>'}`);

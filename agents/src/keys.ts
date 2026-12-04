// Makes (once) and loads the keys the agent scripts use, in agents/.keys/ (git-ignored, testnet only).
//   - <agent>.json: the agent's SLH-DSA key pair. The secret signs every AgentAccount call.
//   - relayer.json: an ordinary ECDSA key that only pays gas. It cannot move the account's money.
//
//   cd agents && node src/keys.ts [agent=alice]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { bytesToHex, hexToBytes, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { keygen } from './pq/slhDsa.ts';

const DIR = new URL('../.keys/', import.meta.url);

export type AgentKeys = { publicKey: Uint8Array; secretKey: Uint8Array };

export function loadAgent(name: string): AgentKeys {
  const k = JSON.parse(readFileSync(new URL(`${name}.json`, DIR), 'utf8'));
  return { publicKey: hexToBytes(k.publicKey), secretKey: hexToBytes(k.secretKey) };
}

export function loadRelayerKey(): Hex {
  return JSON.parse(readFileSync(new URL('relayer.json', DIR), 'utf8')).privateKey;
}

function ensure(file: string, make: () => object): object {
  const url = new URL(file, DIR);
  if (existsSync(url)) return JSON.parse(readFileSync(url, 'utf8'));
  const value = make();
  writeFileSync(url, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  return value;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const name = process.argv[2] ?? 'alice';
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const agent = ensure(`${name}.json`, () => {
    const k = keygen();
    return { publicKey: bytesToHex(k.publicKey), secretKey: bytesToHex(k.secretKey) };
  }) as { publicKey: Hex };
  const relayer = ensure('relayer.json', () => {
    const privateKey = generatePrivateKey();
    return { privateKey, address: privateKeyToAccount(privateKey).address };
  }) as { address: Hex };
  console.log(`${name} PQ public key: ${agent.publicKey}`);
  console.log(`relayer address:   ${relayer.address}`);
  console.log(`(kept in ${DIR.pathname}; existing keys are never overwritten)`);
}

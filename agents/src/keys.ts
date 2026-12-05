// Makes (once) and loads the keys the agent scripts use, in agents/.keys/ (git-ignored, testnet only).
//   - <agent>.json: the agent's SLH-DSA key pair. The secret signs every AgentAccount call.
//   - relayer.json: an ordinary ECDSA key that only pays gas. It cannot move the account's money.
//   - <agent>-record.json: the agent runtime's Sepolia key. It may set only its own price, context and x402
//     endpoint in ENS (QueueRegistrar's per-key grants), never addresses or payment records.
//   - <name>-wallet.json: a plain ECDSA wallet for a buyer that has no AgentAccount (an outside agent, like carol).
//   - facilitator.json: the x402 facilitator's ECDSA key. Its Hedera account only pays the fees of `exact`
//     payments it settles; it never holds anyone's money, and no provider process ever sees it.
//   - namer.json: the Namer's ECDSA key, the same address on Hedera and Sepolia. It is QueueDirectory's
//     metadata authority and QueueRegistrar's only caller, so it names, lists and prunes services.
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

export function loadRecordKey(name: string): Hex {
  return JSON.parse(readFileSync(new URL(`${name}-record.json`, DIR), 'utf8')).privateKey;
}

export function loadNamerKey(): Hex {
  return JSON.parse(readFileSync(new URL('namer.json', DIR), 'utf8')).privateKey;
}

/** The facilitator's fee-payer key: facilitator.json. Made on first use. */
export function loadFacilitatorKey(): Hex {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  return (ensure('facilitator.json', () => {
    const privateKey = generatePrivateKey();
    return { privateKey, address: privateKeyToAccount(privateKey).address };
  }) as { privateKey: Hex }).privateKey;
}

/** A plain ECDSA wallet (an outside-style buyer, e.g. carol): <name>-wallet.json. Made on first use. */
export function loadWalletKey(name: string): Hex {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  return (ensure(`${name}-wallet.json`, () => {
    const privateKey = generatePrivateKey();
    return { privateKey, address: privateKeyToAccount(privateKey).address };
  }) as { privateKey: Hex }).privateKey;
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
  const record = ensure(`${name}-record.json`, () => {
    const privateKey = generatePrivateKey();
    return { privateKey, address: privateKeyToAccount(privateKey).address };
  }) as { address: Hex };
  const namer = ensure('namer.json', () => {
    const privateKey = generatePrivateKey();
    return { privateKey, address: privateKeyToAccount(privateKey).address };
  }) as { address: Hex };
  console.log(`${name} PQ public key: ${agent.publicKey}`);
  console.log(`relayer address:   ${relayer.address}`);
  console.log(`${name} record key:  ${record.address}`);
  console.log(`namer address:     ${namer.address}`);
  console.log(`(kept in ${DIR.pathname}; existing keys are never overwritten)`);
}

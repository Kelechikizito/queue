// Starts the provider for one of an operator's services, from its registration file:
//   - the payee is the account QueueDirectory lists for the service (it must be listed, and be this agent's)
//   - the price and model come from the file; the model's hash from Ollama (it must be pulled)
//   - receipts go to the service's HCS topic, if it has one
//
//   cd agents && node src/provider/main.ts <agent> <service>     e.g.  alice llama-3b

import { readFileSync } from 'node:fs';

import { bytesToHex, namehash, parseAbi, type Hex } from 'viem';
import { hederaTestnet } from 'viem/chains';

import { loadAgent, loadRelayerKey } from '../keys.ts';
import { DIRECTORY, PARENT } from '../namer/config.ts';
import { validate } from '../namer/registration.ts';
import { hederaClients, USDC } from '../relayer/relay.ts';
import { ESCROW, escrowReader } from './chain.ts';
import { Channels, Ledger } from './channels.ts';
import { hcsClient, post, postQueue, receiptMessage } from './hcs.ts';
import { modelHash, ollama, type Infer } from './ollama.ts';
import type { Receipt } from './receipt.ts';
import { parsePrice } from './price.ts';
import { createProvider } from './server.ts';

const directoryAbi = parseAbi(['function serviceOf(bytes32 serviceNode) view returns (uint256 tokenId, address account)']);
const accountAbi = parseAbi(['function publicKey() view returns (bytes)']);

/** An operator's service from its registration file, checked against QueueDirectory and the operator's key. */
export async function loadService(agent: string, label: string) {
  const reg = validate(JSON.parse(readFileSync(new URL(`../../registrations/${agent}.json`, import.meta.url), 'utf8')));
  const svc = reg.queue.services.find((s) => s.label === label);
  if (!svc) throw new Error(`${agent}.json has no service ${label}`);
  if (!svc.model || !svc.price) throw new Error(`${label} needs a model and a price`);
  const name = `${label}.${reg.queue.label}.${PARENT}`;
  const node = namehash(name);

  const keys = loadAgent(agent);
  const { publicClient } = hederaClients(loadRelayerKey());
  const [tokenId, payee] = await publicClient.readContract({ address: DIRECTORY, abi: directoryAbi, functionName: 'serviceOf', args: [node] });
  if (tokenId === 0n) throw new Error(`${name} isn't listed in QueueDirectory yet: publish it and run the Namer`);
  const pk = await publicClient.readContract({ address: payee, abi: accountAbi, functionName: 'publicKey' });
  if (pk.toLowerCase() !== bytesToHex(keys.publicKey)) throw new Error(`${agent}'s key doesn't own ${payee}`);
  return { svc: svc as typeof svc & { model: string; price: string }, name, node, keys, publicClient, payee, tokenId };
}

/** Posts one line per receipt to the service's HCS topic, in order, in the background. */
export async function hcsPublisher(label: string, name: string, topic: string | undefined) {
  if (!topic) {
    console.warn(`${label} has no hcsTopic: receipts are not logged (node src/provider/createTopic.ts ${name})`);
    return (_line: string) => {};
  }
  const { client } = await hcsClient(loadRelayerKey());
  const enqueue = postQueue((m) => post(client, topic, m), console.log);
  return (line: string) => void enqueue(line);
}

/** Starts the x402 server for a loaded service, answering with `infer`. */
export function serve(
  s: Awaited<ReturnType<typeof loadService>>,
  label: string,
  infer: Infer,
  hash: Hex,
  publish: (receipt: Receipt, digest: Hex) => void,
): void {
  const { svc, name, node, keys, publicClient, payee, tokenId } = s;
  const url = svc.x402;
  const service = {
    name,
    node,
    payee,
    escrow: ESCROW,
    chainId: BigInt(hederaTestnet.id),
    usdc: USDC,
    price: parsePrice(svc.price),
    priceText: svc.price,
    model: svc.model,
    modelHash: hash,
    url,
  };
  const channels = new Channels(service, escrowReader(publicClient), Ledger.at(new URL(`../../.keys/provider-${label}.json`, import.meta.url)));
  const server = createProvider({ service, channels, keys, infer, publish });
  const port = Number(new URL(url).port || 80);
  server.listen(port, () => {
    console.log(`${name} (QueueDirectory #${tokenId}) on ${url}`);
    console.log(`  model ${svc.model} ${hash.slice(0, 18)}…, ${svc.price}, payee ${payee}`);
    console.log(`  receipts → ${svc.hcsTopic ? `HCS ${svc.hcsTopic}` : 'nowhere'}; channels kept in .keys/provider-${label}.json`);
  });
}

export async function main(agent: string, label: string): Promise<void> {
  const s = await loadService(agent, label);
  const post = await hcsPublisher(label, s.name, s.svc.hcsTopic);
  serve(s, label, ollama, await modelHash(s.svc.model), (receipt, digest) => post(receiptMessage(s.name, receipt, digest)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [agent, label] = process.argv.slice(2);
  if (!agent || !label) throw new Error('usage: node src/provider/main.ts <agent> <service>');
  await main(agent, label);
}

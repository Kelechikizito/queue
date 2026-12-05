// An operator publishes its registration file again, e.g. with a new service. Its AgentAccount owns its ERC-8004
// entry, so the call is IdentityRegistry.setAgentURI(agentId, file), signed by the operator's SLH-DSA key and
// carried by the relayer. The Namer sees the URIUpdated event and names and lists the new services.
//
//   cd agents && node src/operator/publish.ts <agent> <account>
//   e.g.  node src/operator/publish.ts alice 0x02B6cC30dF2e3d1F3A64f5C220e958542706069E

import { readFileSync } from 'node:fs';

import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { loadAgent, loadRelayerKey } from '../keys.ts';
import { IDENTITY_REGISTRY } from '../namer/config.ts';
import { parseAgentUri, toDataUri, validate } from '../namer/registration.ts';
import { hederaClients, relay } from '../relayer/relay.ts';

const identityAbi = parseAbi([
  'function setAgentURI(uint256 agentId, string newURI)',
  'function tokenURI(uint256 agentId) view returns (string)',
]);
const accountAbi = parseAbi(['function I_AGENT_ID() view returns (uint256)']);

const [name, accountArg] = process.argv.slice(2);
if (!name || !accountArg) throw new Error('usage: node src/operator/publish.ts <agent> <account>');
const account = getAddress(accountArg);

const reg = validate(JSON.parse(readFileSync(new URL(`../../registrations/${name}.json`, import.meta.url), 'utf8')));
const uri = toDataUri(reg);

const { publicClient, wallet } = hederaClients(loadRelayerKey());
const agentId = await publicClient.readContract({ address: account, abi: accountAbi, functionName: 'I_AGENT_ID' });
const current = await publicClient.readContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: 'tokenURI', args: [agentId] });
if (current === uri) {
  console.log(`ERC-8004 #${agentId} already has this registration file; nothing to do`);
  process.exit(0);
}
const before = new Set(parseAgentUri(current).queue.services.map((s) => s.label));
const added = reg.queue.services.filter((s) => !before.has(s.label)).map((s) => s.label);
console.log(`ERC-8004 #${agentId}: publishing ${name}'s file (${uri.length} bytes); new services: ${added.join(', ') || 'none'}`);

const data = encodeFunctionData({ abi: identityAbi, functionName: 'setAgentURI', args: [agentId, uri] });
await relay(publicClient, wallet, loadAgent(name), account, { target: IDENTITY_REGISTRY, value: 0n, data });
console.log('done: run the Namer (make namer-once) to name and list the new services');

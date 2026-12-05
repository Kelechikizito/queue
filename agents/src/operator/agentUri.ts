// Prints an operator's agentURI: its registration file (agents/registrations/<name>.json) as a data: URI.
// `make create-agent` passes it to AgentFactory.create, so the file lives on-chain in ERC-8004.
//   cd agents && node src/operator/agentUri.ts [name=alice]
//
// The x402 endpoint is local until the provider server exists (checkpoint 12); the agent's record key
// updates it in ENS then.

import { readFileSync } from 'node:fs';

import { toDataUri, validate } from '../namer/registration.ts';

const name = process.argv[2] ?? 'alice';
const file = new URL(`../../registrations/${name}.json`, import.meta.url);
process.stdout.write(toDataUri(validate(JSON.parse(readFileSync(file, 'utf8')))));

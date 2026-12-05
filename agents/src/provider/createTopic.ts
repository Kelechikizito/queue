// Creates a service's receipt topic on HCS. The relayer pays (a cent or so) and holds the submit key.
// Put the printed id in the service's `hcsTopic` in its registration file before publishing it.
//
//   cd agents && node src/provider/createTopic.ts llama-3b.alice.queue.eth

import { loadRelayerKey } from '../keys.ts';
import { createTopic, hcsClient } from './hcs.ts';

const name = process.argv[2];
if (!name) throw new Error('usage: node src/provider/createTopic.ts <service name>');

const { client, key } = await hcsClient(loadRelayerKey());
const topicId = await createTopic(client, key, `queue receipts: ${name}`);
console.log(`topic ${topicId} for ${name}: https://hashscan.io/testnet/topic/${topicId}`);
client.close();

// Creates the key vault's HCS topic (checkpoint 22e), once. The guardian-relay wallet pays and holds the submit key,
// so only the app's /api/vault route can post to it. Each message is an agent kit locked to its creator's passkey
// (frontend/lib/vault/format.ts). Put the printed id in frontend/lib/queue/chain.ts as VAULT_TOPIC.
//
//   cd agents && node src/app/createVaultTopic.ts

import { loadWalletKey } from '../keys.ts';
import { createTopic, hcsClient } from '../provider/hcs.ts';

const { client, key } = await hcsClient(loadWalletKey('guardian-relay'));
const topicId = await createTopic(client, key, 'Queue key vault: agent kits locked to their creators\' passkeys');
console.log(`vault topic ${topicId}: https://hashscan.io/testnet/topic/${topicId}`);
client.close();

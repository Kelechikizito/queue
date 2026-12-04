// Checkpoint 4: does viem look up a Hedera address through ENSv2 on Sepolia?
//   cd agents && node src/ens/checkResolve.ts [name...]

import { HEDERA_TESTNET_COIN_TYPE, resolveHederaAddress, sepoliaClient } from './hederaAddress.ts';

const client = sepoliaClient(process.env.SEPOLIA_RPC_URL);
const names = process.argv.slice(2).length ? process.argv.slice(2) : ['queue.eth'];

console.log(`coin type for Hedera testnet: ${HEDERA_TESTNET_COIN_TYPE}`);
for (const name of names) {
  const resolver = await client.getEnsResolver({ name }).catch((e: Error) => `error: ${e.message.split('\n')[0]}`);
  const owner = await client.getEnsAddress({ name }).catch((e: Error) => `error: ${e.message.split('\n')[0]}`);
  const hedera = await resolveHederaAddress(client, name).catch((e: Error) => `error: ${e.message.split('\n')[0]}`);
  console.log(`${name}: resolver ${resolver}, ETH addr ${owner}, Hedera addr ${hedera}`);
}

// Collects an agent's gas debts now (the swarm also does it on its own every 10 minutes), and shows the bill.
//
//   cd agents && node src/relayer/collectGas.ts <agent> <account> [--min 0]     e.g.  bob 0x1d0D…

import { getAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { loadFacilitatorKey, loadRelayerKey } from '../keys.ts';
import { collect } from './gas.ts';
import { hederaClients } from './relay.ts';
import { gasPoster } from './gasPost.ts';

const [agent, accountArg, flag, minArg] = process.argv.slice(2);
if (!agent || !accountArg) throw new Error('usage: node src/relayer/collectGas.ts <agent> <account> [--min <units>]');
const account = getAddress(accountArg);
const relayerKey = loadRelayerKey();
const { publicClient, wallet } = hederaClients(relayerKey);
const { post, service } = await gasPoster(agent);

console.log(`gas owed by ${agent} (${account}):`);
const done = await collect({
  publicClient, relayer: wallet, account, post, service,
  to: { relayer: privateKeyToAccount(relayerKey).address, facilitator: privateKeyToAccount(loadFacilitatorKey()).address },
  ...(flag === '--min' ? { min: BigInt(minArg ?? '0') } : {}),
});
if (!done.length) console.log('nothing collected');

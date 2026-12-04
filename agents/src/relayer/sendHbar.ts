// Checkpoint 6 (HBAR version): the AgentAccount sends HBAR, carried by the relayer, allowed only by the PQ signature.
// Inside Hedera's EVM, value is in tinybars: 1 HBAR = 100,000,000.
//
//   cd agents && node src/relayer/sendHbar.ts <account> <to> <hbar, e.g. 1> [agent=alice]

import { getAddress, parseUnits } from 'viem';

import { loadAgent, loadRelayerKey } from '../keys.ts';
import { accountAbi, hederaClients, relay } from './relay.ts';

const [accountArg, toArg, amountArg, agentName = 'alice'] = process.argv.slice(2);
if (!accountArg || !toArg || !amountArg) {
  console.error('usage: node src/relayer/sendHbar.ts <account> <to> <hbar> [agent]');
  process.exit(1);
}
const account = getAddress(accountArg);
const to = getAddress(toArg);
const tinybars = parseUnits(amountArg, 8);

const { publicClient, wallet } = hederaClients(loadRelayerKey());
// eth_getBalance answers in weibars (18 decimals); 1 HBAR = 1e18 here.
const hbar = async (who: `0x${string}`) => Number(await publicClient.getBalance({ address: who })) / 1e18;

console.log(`relayer ${wallet.account!.address}; account ${account} holds ${await hbar(account)} HBAR`);
const before = await hbar(to);

const call = { target: to, value: tinybars, data: '0x' as const };
const result = await relay(publicClient, wallet, loadAgent(agentName), account, call);

console.log(`${to} HBAR: ${before} → ${await hbar(to)}`);
console.log(`HashScan: https://hashscan.io/testnet/transaction/${result.execute}`);

try {
  await publicClient.simulateContract({
    address: account,
    abi: accountAbi,
    functionName: 'execute',
    args: [call.target, call.value, call.data, result.nonce],
    account: wallet.account!,
  });
  console.log('REPLAY ACCEPTED: this should never happen');
  process.exitCode = 1;
} catch (e) {
  const lines = (e as Error).message.split('\n');
  console.log(`replay refused: ${lines.find((l) => l.includes('AgentAccount__')) ?? lines[0]}`);
}

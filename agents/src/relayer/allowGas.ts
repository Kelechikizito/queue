// Lets the relayer collect an agent's gas debts: the AgentAccount approves the relayer for a capped USDC allowance.
// One PQ-signed call. Run it again with 0 to take the right away.
//
//   cd agents && node src/relayer/allowGas.ts <agent> <account> [cap in USDC units, default 2000000 = 2 USDC]

import { encodeFunctionData, erc20Abi, getAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { loadAgent, loadRelayerKey } from '../keys.ts';
import { hederaClients, relay, USDC } from './relay.ts';

const [agent, accountArg, capArg = '2000000'] = process.argv.slice(2);
if (!agent || !accountArg) throw new Error('usage: node src/relayer/allowGas.ts <agent> <account> [cap]');
const account = getAddress(accountArg);
const cap = BigInt(capArg);
const relayerKey = loadRelayerKey();
const spender = privateKeyToAccount(relayerKey).address;
const { publicClient, wallet } = hederaClients(relayerKey);

const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, cap] });
const { execute } = await relay(publicClient, wallet, loadAgent(agent), account, { target: USDC, value: 0n, data });
const now = await publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'allowance', args: [account, spender] });
console.log(`${agent}'s account ${account} lets the relayer ${spender} collect up to ${Number(now) / 1e6} USDC of gas`);
console.log(`https://hashscan.io/testnet/transaction/${execute}`);

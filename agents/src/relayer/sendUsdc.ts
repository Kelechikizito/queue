// Checkpoint 6: the AgentAccount sends USDC, carried by the relayer, allowed only by the PQ signature.
//
//   cd agents && node src/relayer/sendUsdc.ts <account> <to> <usdc, e.g. 1.5> [agent=alice]

import { encodeFunctionData, erc20Abi, getAddress, parseUnits } from 'viem';

import { loadAgent, loadRelayerKey } from '../keys.ts';
import { USDC, accountAbi, hederaClients, relay } from './relay.ts';

const [accountArg, toArg, amountArg, agentName = 'alice'] = process.argv.slice(2);
if (!accountArg || !toArg || !amountArg) {
  console.error('usage: node src/relayer/sendUsdc.ts <account> <to> <usdc> [agent]');
  process.exit(1);
}
const account = getAddress(accountArg);
const to = getAddress(toArg);
const amount = parseUnits(amountArg, 6);

const { publicClient, wallet } = hederaClients(loadRelayerKey());
const balance = (who: `0x${string}`) =>
  publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [who] });

console.log(`relayer ${wallet.account!.address}; account ${account} holds ${Number(await balance(account)) / 1e6} USDC`);
const before = await balance(to);

const call = {
  target: USDC,
  value: 0n,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }),
};
const result = await relay(publicClient, wallet, loadAgent(agentName), account, call);

const after = await balance(to);
console.log(`${to} USDC: ${Number(before) / 1e6} → ${Number(after) / 1e6}`);
console.log(`HashScan: https://hashscan.io/testnet/transaction/${result.execute}`);

// Replay: the same signed call again must be refused, because its nonce is used.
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
  console.log(`replay refused: ${(e as Error).message.split('\n').find((l) => l.includes('AgentAccount__')) ?? (e as Error).message.split('\n')[0]}`);
}

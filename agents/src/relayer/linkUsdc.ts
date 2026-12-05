// Links USDC to Queue's relayer or facilitator account (HIP-719 `associate()`), so agents can pay their gas back
// to it in USDC. Once per account; the key's own account pays (~0.05 HBAR).
//
//   cd agents && node src/relayer/linkUsdc.ts <relayer | facilitator>

import { erc20Abi, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { loadFacilitatorKey, loadRelayerKey } from '../keys.ts';
import { accountIdOf, MIRROR } from '../provider/hcs.ts';
import { hederaClients, USDC } from './relay.ts';

const who = process.argv[2];
if (who !== 'relayer' && who !== 'facilitator') throw new Error('usage: node src/relayer/linkUsdc.ts <relayer | facilitator>');
const key = who === 'relayer' ? loadRelayerKey() : loadFacilitatorKey();
const account = privateKeyToAccount(key);
const { publicClient, wallet } = hederaClients(key);
const id = await accountIdOf(account.address);

const linked = ((await (await fetch(`${MIRROR}/api/v1/accounts/${id}/tokens?token.id=0.0.429274`)).json()) as { tokens: unknown[] }).tokens.length > 0;
if (linked) {
  console.log(`${who} ${id} (${account.address}) already holds USDC`);
} else {
  const hash = await wallet.writeContract({ address: USDC, abi: parseAbi(['function associate() returns (uint256)']), functionName: 'associate', account, chain: wallet.chain, gas: 1_000_000n });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`${who} ${id}: USDC linked, ${r.status}: https://hashscan.io/testnet/transaction/${hash}`);
}
const usdc = await publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
console.log(`balance ${Number(usdc) / 1e6} USDC`);

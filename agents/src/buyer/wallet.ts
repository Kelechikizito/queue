// Sets up a plain wallet buyer (an outside-style agent, e.g. carol): makes its ECDSA key once, and once it has
// HBAR, links USDC to it (HIP-719 `associate()`), so it can receive USDC. Run it again to see where it stands.
//
//   cd agents && node src/buyer/wallet.ts <name>      e.g.  carol

import { erc20Abi, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { loadWalletKey } from '../keys.ts';
import { accountIdOf, MIRROR } from '../provider/hcs.ts';
import { hederaClients, USDC } from '../relayer/relay.ts';

const name = process.argv[2];
if (!name) throw new Error('usage: node src/buyer/wallet.ts <name>');
if (name.startsWith('0x')) throw new Error(`give the wallet's name (e.g. demo), not its address: ${name}`);
const key = loadWalletKey(name);
const account = privateKeyToAccount(key);
const { publicClient, wallet } = hederaClients(key);

console.log(`${name}: ${account.address}`);
const hbar = await publicClient.getBalance({ address: account.address });
if (hbar === 0n) {
  console.log('no HBAR yet: send it some (make fund-wallet WALLET=…) and run this again');
  process.exit(0);
}
const id = await accountIdOf(account.address);
console.log(`Hedera account ${id}, ${Number(hbar) / 1e18} HBAR`);

const res = await fetch(`${MIRROR}/api/v1/accounts/${id}/tokens?token.id=0.0.429274`);
const linked = ((await res.json()) as { tokens: unknown[] }).tokens.length > 0;
if (!linked) {
  console.log('linking USDC (associate)…');
  const hash = await wallet.writeContract({ address: USDC, abi: parseAbi(['function associate() returns (uint256)']), functionName: 'associate', account, chain: wallet.chain, gas: 1_000_000n });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`  ${r.status}: https://hashscan.io/testnet/transaction/${hash}`);
}
const usdc = await publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
console.log(`USDC linked; balance ${Number(usdc) / 1e6} USDC`);

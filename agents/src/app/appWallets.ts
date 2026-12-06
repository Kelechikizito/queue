// The app's keys (checkpoint 18), made once in agents/.keys/ like any plain wallet:
//   demo            pays for visitors' questions on /demo (needs HBAR, linked USDC, and USDC)
//   guardian-relay  pays the gas to send passkey approvals and freezes, and new agents' consents (HBAR only)
//
//   node src/app/appWallets.ts          their addresses and balances, to fund them
//   node src/app/appWallets.ts --env    the app's settings, KEY=value, for Vercel (secret: paste them nowhere else)

import { privateKeyToAccount } from 'viem/accounts';

import { loadWalletKey } from '../keys.ts';
import { MIRROR } from '../provider/hcs.ts';

const demo = loadWalletKey('demo');
const relay = loadWalletKey('guardian-relay');

if (process.argv.includes('--env')) {
  console.log(`DEMO_WALLET_KEY=${demo}`);
  console.log(`GUARDIAN_RELAY_KEY=${relay}`);
  if (process.env.SEPOLIA_RPC_URL) console.log(`SEPOLIA_RPC_URL=${process.env.SEPOLIA_RPC_URL}`);
  process.exit(0);
}

const wallets = [
  ['demo', demo, 'HBAR (make fund-wallet), then make wallet BUYER=demo to link USDC, then USDC (make send-usdc)'],
  ['guardian-relay', relay, 'HBAR only (make fund-wallet)'],
] as const;

for (const [name, key, needs] of wallets) {
  const address = privateKeyToAccount(key).address;
  const res = await fetch(`${MIRROR}/api/v1/accounts/${address}`);
  if (!res.ok) {
    console.log(`${name}: ${address}, no Hedera account yet. Needs ${needs}`);
    continue;
  }
  const j = (await res.json()) as { account: string; balance: { balance: number; tokens: { token_id: string; balance: number }[] } };
  const usdc = j.balance.tokens.find((t) => t.token_id === '0.0.429274');
  console.log(
    `${name}: ${address} (${j.account}), ${j.balance.balance / 1e8} HBAR` +
      (name === 'demo' ? `, ${usdc ? `${usdc.balance / 1e6} USDC` : 'USDC not linked'}` : ''),
  );
}

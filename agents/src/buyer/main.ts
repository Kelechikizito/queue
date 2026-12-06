// The buyer agent, end to end: look a service up by name, open a channel (or reuse one), make paid calls, check
// every receipt, and find them on HCS.
//
//   cd agents && node src/buyer/main.ts <buyer> <account | wallet> <service name> [calls=3]
//   e.g.  node src/buyer/main.ts bob 0x1d0D… llama-3b.alice.queue.eth      bob's AgentAccount (PQ-signed)
//         node src/buyer/main.ts carol wallet research.bob.queue.eth        carol's plain wallet (ECDSA)
//
// Options (environment): DEPOSIT (USDC units, default 500000 = 0.5 USDC), DURATION (seconds, default 1 day),
// ALLOWANCE (USDC units approved once, default 5 USDC), QUESTIONS (questions separated by |), SEPOLIA_RPC_URL.

import { getAddress, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';

import { sepoliaClient } from '../ens/hederaAddress.ts';
import { loadAgent, loadRelayerKey, loadWalletKey } from '../keys.ts';
import { ESCROW } from '../provider/chain.ts';
import { CLOSE_MARGIN_SECONDS } from '../provider/channels.ts';
import { hederaClients, USDC } from '../relayer/relay.ts';
import { BuyerClient, type Body } from './client.ts';
import { findOnTopic } from './hcs.ts';
import { ensReaders, lookupService } from './lookup.ts';
import { accountPayer, ensureChannel, walletPayer, type Payer } from './open.ts';
import { pqSigner, TabBook, walletSigner, type VoucherSigner } from './tab.ts';

const MODEL_QUESTIONS = [
  'Name three rivers in Africa. One line.',
  'What is 17 times 23? Answer with the number only.',
  'Give one sentence on why post-quantum signatures matter for long-lived wallets.',
];
const RESEARCH_QUESTIONS = [
  'Should a small online shop accept stablecoin payments? Give the main pros and cons.',
  'How do payment channels make many small payments cheap?',
  'What should an AI agent check before paying another agent for work?',
];

const [buyer, accountArg, serviceName, callsArg = '3'] = process.argv.slice(2);
if (!buyer || !accountArg || !serviceName) {
  throw new Error('usage: node src/buyer/main.ts <buyer> <account | wallet> <service name> [calls=3]');
}
const calls = Number(callsArg);
const deposit = BigInt(process.env.DEPOSIT ?? 500_000);
const duration = BigInt(process.env.DURATION ?? 86_400);
const allowance = BigInt(process.env.ALLOWANCE ?? 5_000_000);
const usdc = (units: bigint) => `${(Number(units) / 1e6).toFixed(6)} USDC`;

// 1. Look the service up in ENS.
console.log(`1. ${serviceName} in ENS (Sepolia)`);
const readers = ensReaders(sepoliaClient(process.env.SEPOLIA_RPC_URL));
const { publicClient, wallet: relayer } = hederaClients(loadRelayerKey());
const info = await lookupService(serviceName, readers, publicClient);
console.log(`   payee ${info.payee}, ${info.priceText}, model ${info.model}`);
console.log(`   x402 ${info.endpoint}, receipts on HCS ${info.hcsTopic ?? '(none)'}, signed by ${info.operator}'s key`);
console.log(`   ENSIP-28: ${info.linkedAccount ? 'the payee is a linked account the account itself confirms ✓' : info.linkedAccount === false ? 'NOT confirmed' : 'no linked accounts listed'}`);
// A name that lists its accounts but not this payee is pointing money somewhere it doesn't vouch for: don't pay.
if (info.linkedAccount === false) throw new Error(`${info.operator} does not confirm ${info.payee} as its account (ENSIP-28): not paying`);

// Who pays: an AgentAccount (PQ key, relayer pays gas) or a plain wallet (ECDSA, pays its own gas).
let payer: Payer;
let signer: VoucherSigner;
if (accountArg === 'wallet') {
  const key = loadWalletKey(buyer);
  const account = privateKeyToAccount(key);
  payer = walletPayer(publicClient, hederaClients(key).wallet, account);
  signer = walletSigner(account);
} else {
  const agent = loadAgent(buyer);
  payer = accountPayer(publicClient, relayer, agent, getAddress(accountArg));
  signer = pqSigner(agent.secretKey);
}

const book = TabBook.at(new URL(`../../.keys/buyer-${buyer}.json`, import.meta.url));
const net = { escrow: ESCROW, chainId: BigInt(hederaTestnet.id), usdc: USDC };
// A service may re-price while we buy: the client then reads ENS again.
const client = new BuyerClient(info, net, book, signer, fetch, () => lookupService(serviceName, readers));
const questions = process.env.QUESTIONS?.split('|') ?? (info.price.per === 'call' ? RESEARCH_QUESTIONS : MODEL_QUESTIONS);
const body = (content: string): Body => ({ messages: [{ role: 'user', content }], max_tokens: info.price.per === 'call' ? 400 : 128 });

// 2. Ask without paying: the 402 must match ENS.
const terms = await client.quote(body(questions[0]));
console.log(`2. 402 matches ENS: pay ${terms.payTo} through escrow ${terms.extra.escrow}, hold ${terms.amount} units`);

// 3. A channel: reuse an open one with time and room left, else open one.
const [channelId, tab, opened] = await ensureChannel(book, {
  publicClient, payer, escrow: ESCROW, info, deposit, duration, allowance,
  margin: CLOSE_MARGIN_SECONDS + 600, need: BigInt(terms.amount) * BigInt(calls),
  log: (l) => console.log(`   ${l}`),
});
console.log(opened
  ? `3. opened channel ${channelId} from ${payer.address} (${payer.kind}), until ${new Date(tab.expiresAt * 1000).toISOString()}: https://hashscan.io/testnet/transaction/${tab.opened}`
  : `3. reusing channel ${channelId}: spent ${usdc(BigInt(tab.spent))} of ${usdc(BigInt(tab.deposit))}`);

// 4. Paid calls.
console.log(`4. ${calls} paid calls`);
const digests: Hex[] = [];
for (let i = 0; i < calls; i++) {
  const question = questions[i % questions.length];
  const t = performance.now();
  const r = await client.call(channelId, body(question));
  digests.push(r.receipt.digest);
  console.log(`   "${question}"`);
  console.log(`   → ${r.output.replace(/\s+/g, ' ').trim().slice(0, 240)}`);
  console.log(`     charged ${r.charged}, total ${r.spent}, voucher ${tab.voucher!.amount}; receipt ${r.receipt.digest.slice(0, 18)}… signed by ${info.operator} ✓ (${((performance.now() - t) / 1000).toFixed(1)} s)`);
}

// 5. The receipts on HCS (the mirror node lags a few seconds).
if (info.hcsTopic) {
  console.log(`5. receipts on HCS ${info.hcsTopic}`);
  let found = new Map();
  for (let i = 0; i < 12 && found.size < digests.length; i++) {
    await new Promise((r) => setTimeout(r, 5_000));
    found = await findOnTopic(info.hcsTopic, digests);
  }
  for (const d of digests) {
    const f = found.get(d.toLowerCase() as Hex);
    console.log(`   ${d.slice(0, 18)}… ${f ? `#${f.sequence} at ${f.timestamp}` : 'NOT FOUND'}`);
  }
  console.log(`   https://hashscan.io/testnet/topic/${info.hcsTopic}`);
  if (found.size < digests.length) process.exitCode = 1;
}

console.log(`\nchannel ${channelId}: spent ${usdc(BigInt(tab.spent))}, newest voucher ${usdc(BigInt(tab.voucher!.amount))}, deposit ${usdc(BigInt(tab.deposit))}`);
console.log(`the provider settles with: make close-channel AGENT=${info.operator.split('.')[0]} SERVICE=${info.name.split('.')[0]} CHANNEL=${channelId}`);

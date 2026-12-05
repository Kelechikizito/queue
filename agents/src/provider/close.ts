// The provider settles a channel with the newest voucher it holds, claiming only what its receipts show was spent.
// Vouchers are signed ahead of use, so the newest one usually covers a hold that was never used; since checkpoint
// 17 the escrow pays the claim and gives the buyer back the rest.
//   1. An AgentAccount buyer: its SLH-DSA voucher is checked in steps on SlhDsaStepVerifier (PQ check of the
//      voucher). The escrow then asks the buyer's account through ERC-1271, which answers from that check.
//      Any other buyer: its ECDSA signature goes straight into close.
//   2. The operator's PQ key signs ChannelEscrow.close, carried to its AgentAccount (PQ check of the call).
// The relayer pays the gas for both.
//
//   cd agents && node src/provider/close.ts <agent> <service> <channelId>     e.g.  alice llama-3b 1

import { encodeFunctionData, hexToBytes, type Hex } from 'viem';

import { CTX_ERC1271 } from '../account/message.ts';
import { voucherDigest } from '../channel/voucher.ts';
import { loadAgent, loadRelayerKey } from '../keys.ts';
import { hederaClients, proveInSteps, relay } from '../relayer/relay.ts';
import { ESCROW, escrowAbi, escrowReader } from './chain.ts';
import { Ledger, OPEN } from './channels.ts';

const [agent, label, id] = process.argv.slice(2);
if (!agent || !label || !/^\d+$/.test(id ?? '')) throw new Error('usage: node src/provider/close.ts <agent> <service> <channelId>');
const channelId = BigInt(id);

const ledger = Ledger.at(new URL(`../../.keys/provider-${label}.json`, import.meta.url));
const entry = ledger.channels[id];
if (!entry?.voucher) throw new Error(`no voucher kept for channel ${id}`);
if (entry.closed) throw new Error(`channel ${id} already closed: ${entry.closed}`);

const { publicClient, wallet } = hederaClients(loadRelayerKey());
const escrow = escrowReader(publicClient);
const channel = await escrow.channelOf(channelId);
if (channel.status !== OPEN) throw new Error(`channel ${id} isn't open on-chain (status ${channel.status})`);
if (Date.now() / 1000 > channel.expiresAt) throw new Error(`channel ${id} expired: only the buyer's timeout is left`);

const amount = BigInt(entry.voucher.amount);
const signature = Buffer.from(entry.voucher.signature, 'base64');
const digest = voucherDigest(296n, ESCROW, { channelId, serviceNode: channel.serviceNode, cumulativeAmount: amount });
const onChain = await publicClient.readContract({ address: ESCROW, abi: escrowAbi, functionName: 'voucherDigest', args: [channelId, amount] });
if (onChain !== digest) throw new Error('voucher digest differs from the escrow\'s');
const spent = BigInt(entry.spent);
const claim = spent < amount ? spent : amount;
console.log(`channel ${id}: claiming ${claim} (voucher ${amount}) of ${channel.deposit} deposited by ${channel.buyer}`);

let closeSig: Hex = '0x';
const pk = await escrow.pqKeyOf(channel.buyer);
if (pk) {
  console.log('1. the buyer\'s voucher, checked in steps (ERC-1271 context)');
  // Checking the buyer's voucher is the payee's cost: it's what lets the payee get paid.
  await proveInSteps(publicClient, wallet, pk, hexToBytes(digest), CTX_ERC1271, signature, console.log, channel.payee);
} else {
  closeSig = `0x${signature.toString('hex')}`;
}

console.log(`2. ${agent}'s close, signed with its PQ key`);
const data = encodeFunctionData({ abi: escrowAbi, functionName: 'close', args: [channelId, amount, claim, closeSig] });
const { execute } = await relay(publicClient, wallet, loadAgent(agent), channel.payee, { target: ESCROW, value: 0n, data });

entry.closed = execute;
ledger.save();
console.log(`closed: https://hashscan.io/testnet/transaction/${execute}`);

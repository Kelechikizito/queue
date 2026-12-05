// What a swarm earned and spent: every sale it made, what the work cost, and the margin.
//
//   cd agents && ACCOUNT=<the agent's AgentAccount> node src/swarm/margin.ts <service>     e.g.  research
// With ACCOUNT, gas counts too: what was paid back for the agent's transactions, and what's still owed.

import { fmtHbar, fmtUsdc, owed, readCollections } from '../relayer/gas.ts';
import { readMeter } from '../relayer/meter.ts';
import { loadSales } from './main.ts';

const label = process.argv[2];
if (!label) throw new Error('usage: node src/swarm/margin.ts <service>');
const sales = loadSales(label);
const usdc = (units: bigint) => `${(Number(units) / 1e6).toFixed(6)} USDC`;

let revenue = 0n;
let cost = 0n;
for (const s of sales) {
  revenue += BigInt(s.revenue);
  cost += BigInt(s.cost);
  const how = s.tx ? `exact ${s.tx}` : `channel ${s.channelId}`;
  console.log(`${s.at}  ${how}  revenue ${s.revenue}  cost ${s.cost}  (${s.bought.length} calls)  receipt ${s.receipt.slice(0, 18)}…`);
}
console.log(`\n${sales.length} sales: revenue ${usdc(revenue)}, cost ${usdc(cost)}, margin ${usdc(revenue - cost)}`);
const exact = sales.filter((s) => s.tx).length;
console.log(`${exact} paid with exact (settled on the spot; the facilitator's fee is billed as gas), ${sales.length - exact} on channels`);
console.log('(channel sales are before the escrow\'s 1% fee on each side, and the unused part of the last hold on each settled channel)');

// Gas: what bob's transactions cost the relayer and facilitator, paid back (collected) or still owed.
const bobAccount = process.env.ACCOUNT;
if (bobAccount) {
  const collected = readCollections().filter((c) => c.account === bobAccount.toLowerCase());
  const paid = collected.reduce((n, c) => n + BigInt(c.usdc), 0n);
  const debt = owed(bobAccount as `0x${string}`, readMeter(), readCollections());
  const owedHbar = debt.relayer.tinybar + debt.facilitator.tinybar;
  console.log(`\ngas paid back: ${fmtUsdc(paid)} USDC in ${collected.length} collections; still owed ${fmtHbar(owedHbar)} HBAR`);
  console.log(`margin after gas paid: ${usdc(revenue - cost - paid)}`);
}

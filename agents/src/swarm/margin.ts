// What a swarm earned and spent: every sale it made, what the work cost, and the margin.
//
//   cd agents && node src/swarm/margin.ts <service>     e.g.  research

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
  console.log(`${s.at}  channel ${s.channelId}  revenue ${s.revenue}  cost ${s.cost}  (${s.bought.length} calls)  receipt ${s.receipt.slice(0, 18)}…`);
}
console.log(`\n${sales.length} sales: revenue ${usdc(revenue)}, cost ${usdc(cost)}, margin ${usdc(revenue - cost)}`);
console.log('(before the escrow\'s 1% fee on each side, and the unused part of the last hold on each settled channel)');

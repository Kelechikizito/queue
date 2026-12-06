// What an agent has earned: the USDC its account received for its services, read from Hedera's mirror node. A sale
// is either an x402 `exact` payment (Queue's facilitator pays its fee, so its account opens the transaction id) or a
// payment channel closing (ChannelEscrow pays it out). Anything else, like the owner topping the account up, is not
// counted. Only settled money counts: an open channel's calls show up when it closes.

export type MirrorTransaction = {
  transaction_id: string;
  consensus_timestamp: string;
  result: string;
  token_transfers?: { token_id: string; account: string; amount: number }[];
};

export type Earned = { units: number; sales: number; lastTx: string | null };

/** Sums the sales in `txs` (any order) paid to `accountId` in `token`. */
export function earnedFrom(
  txs: MirrorTransaction[],
  accountId: string,
  opts: { token: string; facilitator: string; escrow: string },
): Earned {
  let units = 0;
  let sales = 0;
  let last: MirrorTransaction | null = null;
  const seen = new Set<string>();
  for (const t of txs) {
    if (t.result !== 'SUCCESS' || seen.has(t.transaction_id)) continue;
    seen.add(t.transaction_id);
    const usdc = (t.token_transfers ?? []).filter((x) => x.token_id === opts.token);
    const received = usdc.filter((x) => x.account === accountId && x.amount > 0).reduce((a, x) => a + x.amount, 0);
    if (received <= 0) continue;
    const viaFacilitator = t.transaction_id.startsWith(`${opts.facilitator}-`) || t.transaction_id.startsWith(`${opts.facilitator}@`);
    const viaEscrow = usdc.some((x) => x.account === opts.escrow && x.amount < 0);
    if (!viaFacilitator && !viaEscrow) continue;
    units += received;
    sales += 1;
    if (!last || t.consensus_timestamp > last.consensus_timestamp) last = t;
  }
  return { units, sales, lastTx: last?.transaction_id ?? null };
}

// GET ?account=0x… → what that agent account has earned in USDC (lib/earnings.ts), read fresh from the mirror node,
// so a sale shows on the directory within seconds rather than when the directory's cache next refreshes. Read-only.

import { isAddress } from 'viem';

import { earnedFrom, type MirrorTransaction } from '@/lib/earnings';
import { accountIdOf, ESCROW_ACCOUNT, FACILITATOR_ACCOUNT, MIRROR, USDC_TOKEN_ID } from '@/lib/queue/chain';

/** Up to 500 of the account's most recent transactions: far more than any agent here has. */
const MAX_PAGES = 5;

export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get('account') ?? '';
  if (!isAddress(account)) return Response.json({ error: 'Give an account address.' }, { status: 400 });
  try {
    const accountId = await accountIdOf(account);
    const txs: MirrorTransaction[] = [];
    let next: string | null = `/api/v1/transactions?account.id=${accountId}&limit=100&order=desc`;
    for (let i = 0; next && i < MAX_PAGES; i++) {
      const res = await fetch(`${MIRROR}${next}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`mirror node: ${res.status}`);
      const j = (await res.json()) as { transactions: MirrorTransaction[]; links?: { next?: string | null } };
      txs.push(...j.transactions);
      next = j.links?.next ?? null;
    }
    const earned = earnedFrom(txs, accountId, { token: USDC_TOKEN_ID, facilitator: FACILITATOR_ACCOUNT, escrow: ESCROW_ACCOUNT });
    return Response.json({ account, accountId, ...earned }, { headers: { 'cache-control': 'public, s-maxage=5' } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message.split('\n')[0] : String(e) }, { status: 502 });
  }
}

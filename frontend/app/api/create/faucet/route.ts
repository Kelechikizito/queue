// POST { address } → testnet funds for creating an agent: 5 HBAR, then (once the address has linked USDC) 1 USDC.
// Answers { sent, needsLink }: when needsLink is true, MetaMask must call USDC's associate() and the page asks again.
// lib/create/faucetPlan.ts holds the rules: only what's missing, once per address, a few addresses a day.

import { headers } from 'next/headers';
import { createWalletClient, erc20Abi, http, isAddress, type Address, type Hash, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { holderOf } from '@/lib/create/faucet';
import { admit, given, HBAR_GIFT, planGift, record, USDC_GIFT } from '@/lib/create/faucetPlan';
import { HASHSCAN, HEDERA_RPC, hederaClient, hederaTestnet, USDC_HEDERA } from '@/lib/queue/chain';

export const maxDuration = 60;

/** Stop before the faucet itself can't pay its own fees. */
const FAUCET_FLOOR_TINYBAR = 10n * 10n ** 8n;

export async function POST(req: Request) {
  const key = process.env.FAUCET_WALLET_KEY as Hex | undefined;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return Response.json({ error: 'The faucet is not set up on this server.' }, { status: 503 });

  const b = (await req.json().catch(() => null)) as { address?: unknown } | null;
  if (!isAddress(b?.address as string)) return Response.json({ error: 'Give an address (0x…).' }, { status: 400 });
  const address = b!.address as Address;

  const faucet = privateKeyToAccount(key);
  let plan;
  try {
    plan = planGift(await holderOf(address), given(address));
    const own = await holderOf(faucet.address);
    if ((plan.hbar && own.tinybar < FAUCET_FLOOR_TINYBAR) || (plan.usdc && own.usdc < USDC_GIFT)) {
      return Response.json({ error: "Queue's faucet is empty. Fund your address yourself: portal.hedera.com for HBAR." }, { status: 503 });
    }
  } catch {
    return Response.json({ error: "Couldn't read Hedera's mirror node. Try again shortly." }, { status: 503 });
  }
  if (!plan.hbar && !plan.usdc) return Response.json({ sent: [], needsLink: plan.needsLink });

  const h = await headers();
  const visitor = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local';
  const refused = admit(visitor, address);
  if (refused) return Response.json({ error: refused }, { status: 429 });

  const publicClient = hederaClient();
  const wallet = createWalletClient({ account: faucet, chain: hederaTestnet, transport: http(HEDERA_RPC) });
  const sent: { what: string; hash: Hash; link: string }[] = [];
  try {
    if (plan.hbar) {
      // To an address with no Hedera account yet, this also creates the account.
      const hash = await wallet.sendTransaction({ to: address, value: HBAR_GIFT });
      const r = await publicClient.waitForTransactionReceipt({ hash });
      if (r.status !== 'success') throw new Error(`the HBAR transfer failed: ${hash}`);
      record(address, 'hbar');
      sent.push({ what: '5 HBAR', hash, link: `${HASHSCAN}/transaction/${hash}` });
    }
    if (plan.usdc) {
      const hash = await wallet.writeContract({ address: USDC_HEDERA, abi: erc20Abi, functionName: 'transfer', args: [address, USDC_GIFT], gas: 1_000_000n });
      const r = await publicClient.waitForTransactionReceipt({ hash });
      if (r.status !== 'success') throw new Error(`the USDC transfer failed: ${hash}`);
      record(address, 'usdc');
      sent.push({ what: '1 USDC', hash, link: `${HASHSCAN}/transaction/${hash}` });
    }
  } catch (e) {
    return Response.json({ error: `Sending failed: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`, sent }, { status: 502 });
  }
  return Response.json({ sent, needsLink: plan.needsLink });
}

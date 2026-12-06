// The testnet faucet on /create (checkpoint 22c): a fresh MetaMask address gets what creating an agent needs, 5 HBAR
// for gas and the 1 USDC bond, from a Queue wallet. Testnet money: the bond it pays is not real stake, and the page
// says so. USDC can only arrive once the address has linked it (HIP-719 `associate()`), which only the address
// itself can do, so it takes two calls: HBAR first, then (after MetaMask links USDC) the USDC.
//
// What keeps it from being drained: each address gets each thing once, each visitor two addresses a day, ten a day
// in total, and only what the address is missing.

import 'server-only';

import type { Address } from 'viem';

import { MIRROR, USDC_TOKEN_ID } from '../queue/chain';
import type { Holder } from './faucetPlan';

/** What an address has on Hedera, from the mirror node. A fresh MetaMask address has no account yet. */
export async function holderOf(address: Address): Promise<Holder> {
  const res = await fetch(`${MIRROR}/api/v1/accounts/${address}`, { cache: 'no-store' });
  if (res.status === 404) return { exists: false, tinybar: 0n, usdcLinked: false, usdc: 0n };
  if (!res.ok) throw new Error(`mirror node answered ${res.status}`);
  const j = (await res.json()) as { balance: { balance: number; tokens: { token_id: string; balance: number }[] } };
  const usdc = j.balance.tokens.find((t) => t.token_id === USDC_TOKEN_ID);
  return { exists: true, tinybar: BigInt(j.balance.balance), usdcLinked: !!usdc, usdc: BigInt(usdc?.balance ?? 0) };
}


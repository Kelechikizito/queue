// The guardian relay: a passkey signature is only half a transaction, so this small key pays the gas (~3 HBAR) to
// send it. It sends exactly four calls (approve, reject, freeze, tighten), only to accounts our factory made, and
// only after a dry run passes. Its key is not the main relayer's: it holds a few HBAR. The same wallet also sends a
// new agent's consent steps from /create (app/api/create/consent), above a floor kept for these calls.

import { createWalletClient, http, isAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { accountAbi, madeByFactory, readAgent } from '@/lib/guardian';
import type { WebAuthnAuth } from '@/lib/passkey/pack';
import { HEDERA_RPC, hederaClient, hederaTestnet } from '@/lib/queue/chain';

const OPS = { approve: 'OP_APPROVE', reject: 'OP_REJECT', freeze: 'OP_FREEZE', tighten: 'OP_TIGHTEN' } as const;

/**
 * GET ?account=0x…                       → the account's guardian, policy, frozen flag and held calls
 * GET ?account=0x…&op=freeze&subject=0x…  → the 32 bytes the passkey must sign for that action, now
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const account = url.searchParams.get('account') ?? '';
  if (!isAddress(account)) return Response.json({ error: 'Give an account address (0x…).' }, { status: 400 });
  const op = url.searchParams.get('op') as keyof typeof OPS | null;
  if (!op) {
    try {
      return Response.json(await readAgent(account));
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
    }
  }
  const subject = url.searchParams.get('subject') as Hex | null;
  if (!(op in OPS) || !subject || !/^0x[0-9a-fA-F]{64}$/.test(subject)) return Response.json({ error: 'Malformed request.' }, { status: 400 });
  const client = hederaClient();
  const opHash = await client.readContract({ address: account, abi: accountAbi, functionName: OPS[op] });
  const challenge = await client.readContract({ address: account, abi: accountAbi, functionName: 'passkeyChallenge', args: [opHash, subject] });
  return Response.json({ challenge });
}

type Body = {
  account: Address;
  action: 'approve' | 'reject' | 'freeze' | 'tighten';
  id?: string;
  target?: Address;
  value?: string;
  data?: Hex;
  policy?: { maxChannel: string; dailyLimit: string; maxApproval: string };
  auth: Omit<WebAuthnAuth, 'challengeIndex' | 'typeIndex'> & { challengeIndex: string; typeIndex: string };
};

export async function POST(req: Request) {
  const key = process.env.GUARDIAN_RELAY_KEY as Hex | undefined;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return Response.json({ error: 'The guardian relay is not set up on this server.' }, { status: 503 });

  const b = (await req.json().catch(() => null)) as Body | null;
  if (!b || !isAddress(b.account) || !['approve', 'reject', 'freeze', 'tighten'].includes(b.action) || !b.auth) {
    return Response.json({ error: 'Malformed request.' }, { status: 400 });
  }
  if (!(await madeByFactory(b.account))) return Response.json({ error: 'That account was not made by the Queue factory.' }, { status: 403 });

  const auth = { ...b.auth, challengeIndex: BigInt(b.auth.challengeIndex), typeIndex: BigInt(b.auth.typeIndex) };
  const call =
    b.action === 'approve'
      ? ({ functionName: 'approve', args: [BigInt(b.id!), b.target!, BigInt(b.value ?? '0'), b.data!, auth] } as const)
      : b.action === 'reject'
        ? ({ functionName: 'reject', args: [BigInt(b.id!), auth] } as const)
        : b.action === 'freeze'
          ? ({ functionName: 'freeze', args: [auth] } as const)
          : ({
              functionName: 'tighten',
              args: [{ maxChannel: BigInt(b.policy!.maxChannel), dailyLimit: BigInt(b.policy!.dailyLimit), maxApproval: BigInt(b.policy!.maxApproval) }, auth],
            } as const);

  const relay = privateKeyToAccount(key);
  const publicClient = hederaClient();
  try {
    // A dry run first: a bad signature or a stale challenge costs nothing.
    await publicClient.simulateContract({ address: b.account, abi: accountAbi, account: relay, ...call } as never);
  } catch (e) {
    const reason = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
    return Response.json({ error: `The account refused it: ${reason}` }, { status: 422 });
  }
  const wallet = createWalletClient({ account: relay, chain: hederaTestnet, transport: http(HEDERA_RPC) });
  const hash = await wallet.writeContract({ address: b.account, abi: accountAbi, gas: 900_000n, ...call } as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return Response.json({ hash, status: receipt.status });
}

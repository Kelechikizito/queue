// POST { uri, pk, sender, signature, guardian? } → the ENSIP-28 consent of an agent about to be created, checked on Hedera.
// The browser made the agent's keys and signed the consent; nothing secret comes here. This route recomputes the
// account the factory will create for `sender`, checks the signature is over that account's consent, and sends the
// step verifier's steps from the guardian-relay wallet (lib/create/consentRelay.ts says what limits it).

import { headers } from 'next/headers';
import { hexToBytes, isAddress, isHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';

import { agentConsentDigest, CTX_ERC1271, factoryAbi, guardianOf, parseAgentUri, POLICY } from '@/lib/create/agent';
import { admit, proveInSteps, relayHasRoom } from '@/lib/create/consentRelay';
import { checkName } from '@/lib/names';
import { FACTORY, HASHSCAN, hederaClient } from '@/lib/queue/chain';

/** Two Hedera transactions, each waited for. */
export const maxDuration = 120;

const PK_HEX = 2 + 32 * 2;
const SIG_HEX = 2 + 7_856 * 2;

export async function POST(req: Request) {
  const key = process.env.GUARDIAN_RELAY_KEY as Hex | undefined;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return Response.json({ error: 'The consent relay is not set up on this server.' }, { status: 503 });

  const b = (await req.json().catch(() => null)) as { uri?: unknown; pk?: unknown; sender?: unknown; signature?: unknown; guardian?: unknown } | null;
  const { uri, pk, sender, signature } = b ?? {};
  // The guardian is part of the account's address, so the consent is over the account made with this one.
  const guardian = guardianOf(b?.guardian);
  if (!guardian) return Response.json({ error: "The guardian isn't a P-256 public key." }, { status: 400 });
  if (typeof uri !== 'string' || uri.length > 16_000 || !isAddress(sender as string)) return Response.json({ error: 'Malformed request.' }, { status: 400 });
  if (!isHex(pk) || pk.length !== PK_HEX || !isHex(signature) || signature.length !== SIG_HEX) return Response.json({ error: 'Malformed key or signature.' }, { status: 400 });

  let label: string;
  try {
    const reg = parseAgentUri(uri);
    if (reg.queue.ensOwner.toLowerCase() !== (sender as string).toLowerCase()) throw new Error('the name must be owned by the wallet that creates the agent');
    label = reg.queue.label;
  } catch (e) {
    return Response.json({ error: `Bad registration: ${e instanceof Error ? e.message : String(e)}` }, { status: 400 });
  }

  const client = hederaClient();
  const account = (await client.readContract({
    address: FACTORY,
    abi: factoryAbi,
    functionName: 'accountOf',
    args: [sender as Address, pk, uri, POLICY, guardian],
  })) as Address;
  if ((await client.getCode({ address: account }))?.length) return Response.json({ error: `That agent already exists: ${account}.` }, { status: 409 });
  if (!(await checkName(label)).free) return Response.json({ error: `${label}.queue.eth is taken. Pick another name.` }, { status: 409 });

  const digest = agentConsentDigest(label, account);
  const message = hexToBytes(digest);
  if (!slh_dsa_sha2_128s.verify(hexToBytes(signature), message, hexToBytes(pk), { context: CTX_ERC1271 })) {
    return Response.json({ error: "The signature isn't the agent's consent for that account." }, { status: 400 });
  }

  if (!(await relayHasRoom(privateKeyToAccount(key).address))) {
    return Response.json({ error: "Queue's consent relay is low on HBAR. Try again later, or run make consent." }, { status: 503 });
  }
  const h = await headers();
  const visitor = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local';
  const refused = admit(visitor);
  if (refused) return Response.json({ error: refused }, { status: 429 });

  try {
    const steps = await proveInSteps(key, hexToBytes(pk), message, CTX_ERC1271, hexToBytes(signature));
    return Response.json({ account, digest, steps: steps.map((s) => ({ hash: s, link: `${HASHSCAN}/transaction/${s}` })) });
  } catch (e) {
    return Response.json({ error: `The check on Hedera failed: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` }, { status: 502 });
  }
}

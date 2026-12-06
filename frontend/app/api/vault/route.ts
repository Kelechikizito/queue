// The key vault (checkpoint 22e).
//   POST { record }   a kit locked in the browser to its creator's passkey (base64), posted to the vault topic
//   GET  ?label=x     every locked kit saved for x.queue.eth, and the agent key x's ENS name lists, to check against
// Nothing here can unlock a kit: the secret that does never leaves the creator's device.
//
// What keeps the topic clean: only well-formed records, for a name that is still free (a kit is saved before its
// agent is created), a few per visitor per hour and a cap per day, paid by the guardian-relay wallet.

import { headers } from 'next/headers';
import type { Hex } from 'viem';

import { checkName, isLabel } from '@/lib/names';
import { sepoliaClient, topicLink, VAULT_TOPIC } from '@/lib/queue/chain';
import { ensReaders } from '@/lib/queue/ens';
import { decodeLocked, encodeLocked, fromBase64, MAX_RECORD_BYTES, toBase64 } from '@/lib/vault/format';
import { lockedKitsFor, postLocked } from '@/lib/vault/hcs';

export const maxDuration = 60;

const PER_VISITOR_PER_HOUR = 6;
const PER_DAY = 60;
const visits = new Map<string, number[]>();
let day = '';
let today = 0;

function admit(visitor: string, now = Date.now()): string | null {
  const d = new Date(now).toISOString().slice(0, 10);
  if (d !== day) {
    day = d;
    today = 0;
  }
  if (today >= PER_DAY) return 'The vault has saved its daily limit of kits. Try again tomorrow.';
  const recent = (visits.get(visitor) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PER_VISITOR_PER_HOUR) return `You've saved ${PER_VISITOR_PER_HOUR} kits this hour. Try again later.`;
  visits.set(visitor, [...recent, now]);
  today++;
  return null;
}

export async function POST(req: Request) {
  const key = process.env.GUARDIAN_RELAY_KEY as Hex | undefined;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return Response.json({ error: 'The key vault is not set up on this server.' }, { status: 503 });

  const b = (await req.json().catch(() => null)) as { record?: unknown } | null;
  if (typeof b?.record !== 'string' || b.record.length > MAX_RECORD_BYTES * 2) return Response.json({ error: 'Send the locked kit.' }, { status: 400 });
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(b.record);
  } catch {
    return Response.json({ error: "The locked kit isn't base64." }, { status: 400 });
  }
  const locked = decodeLocked(bytes);
  if (!locked) return Response.json({ error: "That isn't a locked kit." }, { status: 400 });

  try {
    const name = await checkName(locked.label);
    if (!name.free) return Response.json({ error: `${name.name} is already taken. Save the kit before creating the agent.` }, { status: 409 });
  } catch (e) {
    return Response.json({ error: `Couldn't check the name in ENS: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` }, { status: 502 });
  }

  const h = await headers();
  const refused = admit(h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local');
  if (refused) return Response.json({ error: refused }, { status: 429 });

  try {
    const sequence = await postLocked(key, bytes);
    return Response.json({ topic: VAULT_TOPIC, sequence, link: topicLink(VAULT_TOPIC) });
  } catch (e) {
    return Response.json({ error: `Couldn't save to Hedera: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` }, { status: 502 });
  }
}

export async function GET(req: Request) {
  const label = (new URL(req.url).searchParams.get('label') ?? '').trim().toLowerCase().replace(/\.queue\.eth$/, '');
  if (!isLabel(label)) return Response.json({ error: 'Give the agent name, like carol or carol.queue.eth.' }, { status: 400 });
  try {
    const [kits, ensKey] = await Promise.all([
      lockedKitsFor(label),
      ensReaders(sepoliaClient()).text(`${label}.queue.eth`, 'queue.pq-pubkey').catch(() => null),
    ]);
    return Response.json(
      {
        label,
        topic: VAULT_TOPIC,
        ensKey,
        kits: kits.map((k) => ({ record: toBase64(encodeLocked(k)), sequence: k.sequence, at: k.at })),
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (e) {
    return Response.json({ error: `Couldn't read the vault: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` }, { status: 502 });
  }
}

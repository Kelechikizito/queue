// POST { question } → one line of JSON per step (lookup, offer, paid, answer, receipt), as each happens.
// The server pays from the demo wallet; the limits in lib/demo/limits.ts keep it from being drained.

import { headers } from 'next/headers';
import { privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';

import { runDemo, type Step } from '@/lib/demo/buyer';
import { admit, done, lowBalance, MAX_QUESTION, walletBalance } from '@/lib/demo/limits';
import { accountIdOf, DEMO_SERVICE } from '@/lib/queue/chain';

/** A research answer takes about a minute, plus any queue at bob's. */
export const maxDuration = 300;

export async function POST(req: Request) {
  const key = process.env.DEMO_WALLET_KEY as Hex | undefined;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return Response.json({ error: 'The demo wallet is not set up on this server.' }, { status: 503 });

  const body = (await req.json().catch(() => null)) as { question?: unknown } | null;
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question) return Response.json({ error: 'Ask a question.' }, { status: 400 });
  if (question.length > MAX_QUESTION) return Response.json({ error: `Keep the question under ${MAX_QUESTION} characters.` }, { status: 400 });

  const h = await headers();
  const visitor = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local';

  try {
    const low = lowBalance(await walletBalance(await accountIdOf(privateKeyToAccount(key).address)));
    if (low) return Response.json({ error: low }, { status: 503 });
  } catch {
    return Response.json({ error: 'Could not read the demo wallet from the mirror node. Try again shortly.' }, { status: 503 });
  }
  const refused = admit(visitor);
  if (refused) return Response.json({ error: refused }, { status: 429 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (s: Step) => controller.enqueue(enc.encode(JSON.stringify(s) + '\n'));
      try {
        await runDemo({ service: DEMO_SERVICE, question, key, emit });
      } catch (e) {
        emit({ step: 'error', message: e instanceof Error ? e.message : String(e) });
      } finally {
        done();
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } });
}

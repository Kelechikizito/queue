// POST { question, accountId, required, transaction, signatureMap } → steps 3 and 4 as they happen, one JSON line
// each, like /api/demo. The transfer is the one /api/demo/prepare built; the signature is the visitor's wallet's.
// The 402 is checked against ENS again here, since it came back through the browser.

import type { PaymentRequired } from '@x402/core/types';
import { headers } from 'next/headers';

import { askBody, checkOffer, lookup, payAndCheck, type Step } from '@/lib/demo/buyer';
import { admitOwn, done, MAX_QUESTION } from '@/lib/demo/limits';
import { isAccountId, walletSigner } from '@/lib/demo/ownWallet';
import { DEMO_SERVICE } from '@/lib/queue/chain';

/** A research answer takes about a minute, plus any queue at bob's. */
export const maxDuration = 300;

type Body = { question?: unknown; accountId?: unknown; required?: PaymentRequired; transaction?: unknown; signatureMap?: unknown };

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Body | null;
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question || question.length > MAX_QUESTION) return Response.json({ error: 'Ask a question under 500 characters.' }, { status: 400 });
  if (!isAccountId(body?.accountId)) return Response.json({ error: 'Connect a Hedera account first.' }, { status: 400 });
  if (!Array.isArray(body?.required?.accepts) || typeof body.transaction !== 'string' || typeof body.signatureMap !== 'string') {
    return Response.json({ error: 'Missing the signed payment. Start again.' }, { status: 400 });
  }
  const { accountId, required, transaction, signatureMap } = body as { accountId: string; required: PaymentRequired; transaction: string; signatureMap: string };

  const h = await headers();
  const visitor = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local';
  const refused = admitOwn(visitor);
  if (refused) return Response.json({ error: refused }, { status: 429 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (s: Step) => controller.enqueue(enc.encode(JSON.stringify(s) + '\n'));
      try {
        // Steps 1–2 already showed in the browser; re-run them quietly against the 402 the browser sent back.
        const info = await lookup(DEMO_SERVICE, () => {});
        const ask = askBody(question);
        const offer = await checkOffer(info, ask, required);
        const signer = await walletSigner(accountId, offer, transaction, signatureMap);
        await payAndCheck({ info, body: ask, required, offer }, signer, emit);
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

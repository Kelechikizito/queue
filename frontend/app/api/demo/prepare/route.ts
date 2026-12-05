// POST { question, accountId } → steps 1 and 2 (ENS lookup, the 402 checked against ENS), plus the unsigned
// transfer for the visitor's own wallet to sign. Nothing is paid here; /api/demo/pay pays.

import { quote, type Step } from '@/lib/demo/buyer';
import { MAX_QUESTION } from '@/lib/demo/limits';
import { buildTransfer, cannotPay, isAccountId } from '@/lib/demo/ownWallet';
import { DEMO_SERVICE } from '@/lib/queue/chain';

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { question?: unknown; accountId?: unknown } | null;
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question) return Response.json({ error: 'Ask a question.' }, { status: 400 });
  if (question.length > MAX_QUESTION) return Response.json({ error: `Keep the question under ${MAX_QUESTION} characters.` }, { status: 400 });
  if (!isAccountId(body?.accountId)) return Response.json({ error: 'Connect a Hedera account (0.0.x) first.' }, { status: 400 });
  const accountId = body.accountId;

  const steps: Step[] = [];
  try {
    const q = await quote(DEMO_SERVICE, question, (s) => steps.push(s));
    const short = await cannotPay(accountId, BigInt(q.offer.amount));
    if (short) return Response.json({ steps, error: `Can't pay yet: ${short}` }, { status: 402 });
    return Response.json({ steps, required: q.required, ...buildTransfer(accountId, q.offer) });
  } catch (e) {
    return Response.json({ steps, error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}

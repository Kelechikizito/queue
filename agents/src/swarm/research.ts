// research.bob.queue.eth: a swarm. One paid question in; the work is bought from other Queue services; one answer
// out, at a flat price per call. bob keeps the difference between that price and what the work cost him.
//
//   1. plan    ask a member to split the question into 2–3 sub-questions
//   2. notes   ask a member each sub-question
//   3. write   ask a member for the final answer, from the notes
//
// Every member call is a paid Queue call: bob's voucher out, the member's signed receipt back, checked by the buyer
// client. A request comes in through the same provider server as any model (server.ts), so bob's own buyers get a
// receipt signed by bob's key, logged on HCS with what the answer cost him.

import { keccak256, toBytes, type Hex } from 'viem';

import type { Body } from '../buyer/client.ts';
import type { PaidBy } from '../provider/hcs.ts';
import type { Answer, Infer, OllamaRequest } from '../provider/ollama.ts';
import { textHash, type Receipt } from '../provider/receipt.ts';

export const PLAN_PROMPT =
  'You plan research. Split the question into 2 or 3 short, self-contained sub-questions. Reply with only a JSON array of strings.';
export const NOTE_PROMPT = 'Answer the question briefly and factually, in at most 3 sentences.';
export const WRITE_PROMPT = 'Write a clear, well-structured answer to the question using the notes. Do not mention the notes.';
export const MAX_SUBQUESTIONS = 3;
/**
 * The write-up's output cap. A channel settles at its newest voucher, which covers what was spent plus the last
 * call's whole hold, so the unused part of that hold is paid anyway. The write-up is the biggest hold (its prompt
 * carries the notes), so a smaller cap cuts that loss. 384 tokens is ~280 words.
 */
export const WRITE_MAX_TOKENS = 384;

/** One paid call to a member service. */
export type Member = { name: string; ask: (body: Body) => Promise<{ output: string; charged: bigint; tokens: number; digest: Hex }> };

export type Step = { step: 'plan' | 'note' | 'write'; service: string; charged: bigint; digest: Hex };
export type Work = { text: string; tokens: number; cost: bigint; steps: Step[] };

/** What identifies this swarm's "model": its version, members and prompts. Goes into every receipt's modelHash. */
export function swarmHash(members: string[]): Hex {
  return keccak256(toBytes(JSON.stringify({ swarm: 'research/v1', members, prompts: [PLAN_PROMPT, NOTE_PROMPT, WRITE_PROMPT] })));
}

/** The planner's sub-questions: a JSON array of 1–3 non-empty strings anywhere in its answer; else the question itself. */
export function parsePlan(text: string, question: string): string[] {
  const m = /\[[\s\S]*\]/.exec(text);
  try {
    const list = (JSON.parse(m?.[0] ?? '') as unknown[])
      .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
      .map((q) => q.trim().slice(0, 300))
      .slice(0, MAX_SUBQUESTIONS);
    if (list.length) return list;
  } catch {
    // not JSON
  }
  return [question];
}

export async function research(question: string, maxTokens: number, m: { planner: Member; worker: Member; writer: Member }): Promise<Work> {
  const steps: Step[] = [];
  let tokens = 0;
  const ask = async (step: Step['step'], member: Member, system: string, user: string, max: number) => {
    const r = await member.ask({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: max });
    steps.push({ step, service: member.name, charged: r.charged, digest: r.digest });
    tokens += r.tokens;
    return r.output;
  };

  const subs = parsePlan(await ask('plan', m.planner, PLAN_PROMPT, question, 128), question);
  const notes: string[] = [];
  for (const sub of subs) notes.push(`${sub}\n${(await ask('note', m.worker, NOTE_PROMPT, sub, 160)).trim()}`);
  const text = await ask('write', m.writer, WRITE_PROMPT, `Question: ${question}\n\nNotes:\n${notes.join('\n\n')}`, Math.min(maxTokens, WRITE_MAX_TOKENS));
  return { text, tokens, cost: steps.reduce((n, s) => n + s.charged, 0n), steps };
}

/** The question in a request: its last user message. */
export function questionOf(request: OllamaRequest): string {
  const q = [...request.messages].reverse().find((msg) => msg.role === 'user')?.content.trim();
  if (!q) throw new Error('no question');
  return q;
}

/**
 * The swarm as the provider server's `infer`: runs one research job per request, one job at a time (bob's channels
 * to members are spent in order). Keeps each job's work by request hash, for the HCS line and the margin.
 * `queue.waiting` counts the jobs behind the one running: the demand the swarm re-prices on.
 */
export function swarmInfer(
  members: { planner: Member; worker: Member; writer: Member },
  work: Map<Hex, Work>,
  queue: { waiting: number } = { waiting: 0 },
): Infer {
  let tail: Promise<unknown> = Promise.resolve();
  let jobs = 0;
  return (request) => {
    jobs++;
    queue.waiting = jobs - 1;
    const job = tail.then(async (): Promise<Answer> => {
      const w = await research(questionOf(request), request.options.num_predict, members);
      work.set(textHash(JSON.stringify(request)), w);
      return { text: w.text, promptTokens: w.tokens, outputTokens: 0 };
    });
    tail = job.catch(() => {}).finally(() => {
      jobs--;
      queue.waiting = Math.max(0, jobs - 1);
    });
    return job;
  };
}

/**
 * One HCS line per sale: the receipt (as for any service), plus what the answer cost and the receipts it bought.
 * A sale paid with `exact` also names the Hedera transaction that paid bob.
 */
export function saleMessage(service: string, receipt: Receipt, digest: Hex, revenue: bigint, w: Work, paid?: PaidBy): string {
  return JSON.stringify({
    v: 1,
    service,
    channelId: receipt.channelId.toString(),
    cumulativeAmount: receipt.cumulativeAmount.toString(),
    requestHash: receipt.requestHash,
    outputHash: receipt.outputHash,
    modelHash: receipt.modelHash,
    receipt: digest,
    revenue: revenue.toString(),
    cost: w.cost.toString(),
    bought: w.steps.map((s) => s.digest),
    ...(paid ? { paid: { scheme: paid.scheme, payer: paid.payer, tx: paid.transaction } } : {}),
  });
}

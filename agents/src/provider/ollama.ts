// The model, run locally by Ollama with fixed settings (temperature 0, a fixed seed), so a spot checker can run
// the same request again and expect the same answer (checkpoint 17).
//
// The request sent to Ollama is built here, in one fixed shape. Its exact JSON text is what the receipt's
// `requestHash` covers, and it is returned to the buyer, so anyone can re-run it.

import type { Hex } from 'viem';

export const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
export const SEED = 42;
export const NUM_CTX = 4096;
export const MAX_TOKENS = 1024;
export const DEFAULT_MAX_TOKENS = 256;
const MAX_MESSAGES = 32;
const MAX_PROMPT_BYTES = 16_384;

export type Message = { role: 'system' | 'user' | 'assistant'; content: string };

export type OllamaRequest = {
  model: string;
  messages: Message[];
  stream: false;
  options: { temperature: 0; seed: number; num_ctx: number; num_predict: number };
};

export type Answer = { text: string; promptTokens: number; outputTokens: number };
export type Infer = (request: OllamaRequest) => Promise<Answer>;

/** Builds Ollama's request from the buyer's body `{ messages, max_tokens? }`. Throws a short reason if malformed. */
export function buildRequest(model: string, body: unknown): { request: OllamaRequest; promptBytes: number } {
  const b = body as { messages?: unknown; max_tokens?: unknown };
  if (!Array.isArray(b?.messages) || b.messages.length === 0 || b.messages.length > MAX_MESSAGES) {
    throw new Error(`messages must be a list of 1 to ${MAX_MESSAGES}`);
  }
  const messages: Message[] = b.messages.map((m: { role?: unknown; content?: unknown }) => {
    if (!['system', 'user', 'assistant'].includes(m?.role as string) || typeof m.content !== 'string') {
      throw new Error('each message needs a role (system, user or assistant) and text content');
    }
    return { role: m.role as Message['role'], content: m.content };
  });
  const maxTokens = b.max_tokens ?? DEFAULT_MAX_TOKENS;
  if (!Number.isInteger(maxTokens) || (maxTokens as number) < 1 || (maxTokens as number) > MAX_TOKENS) {
    throw new Error(`max_tokens must be a whole number from 1 to ${MAX_TOKENS}`);
  }
  const promptBytes = messages.reduce((n, m) => n + Buffer.byteLength(m.content, 'utf8') + Buffer.byteLength(m.role), 0);
  if (promptBytes > MAX_PROMPT_BYTES) throw new Error(`prompt longer than ${MAX_PROMPT_BYTES} bytes`);
  return {
    request: {
      model,
      messages,
      stream: false,
      options: { temperature: 0, seed: SEED, num_ctx: NUM_CTX, num_predict: maxTokens as number },
    },
    promptBytes,
  };
}

/** Calls Ollama's /api/chat. */
export const ollama: Infer = async (request) => {
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(300_000),
  });
  if (!res.ok) throw new Error(`ollama ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const r = (await res.json()) as { message: { content: string }; prompt_eval_count?: number; eval_count?: number };
  return { text: r.message.content, promptTokens: r.prompt_eval_count ?? 0, outputTokens: r.eval_count ?? 0 };
};

/** The model's sha256 digest in Ollama, as bytes32: the receipt's `modelHash`. Throws if it isn't pulled. */
export async function modelHash(model: string): Promise<Hex> {
  const res = await fetch(`${OLLAMA_URL}/api/tags`).catch(() => {
    throw new Error(`Ollama isn't running at ${OLLAMA_URL}: start it with \`ollama serve\` in its own terminal`);
  });
  if (!res.ok) throw new Error(`ollama ${res.status}: is it running? (ollama serve)`);
  const { models } = (await res.json()) as { models: { name: string; digest: string }[] };
  const found = models.find((m) => m.name === model);
  if (!found) throw new Error(`${model} isn't pulled: ollama pull ${model}`);
  return `0x${found.digest}`;
}

// Copied from agents/src/provider/ollama.ts (Vercel builds only frontend/). The provider builds Ollama's request in
// this one fixed shape; the receipt's `requestHash` covers its exact JSON text, so the buyer rebuilds it to check.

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

const byteLength = (s: string) => new TextEncoder().encode(s).length;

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
  const promptBytes = messages.reduce((n, m) => n + byteLength(m.content) + byteLength(m.role), 0);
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

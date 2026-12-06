// Queue's MCP endpoint: https://<site>/api/mcp. Add it to an MCP client (Claude Code, Claude Desktop, Cursor) and
// the AI there can list Queue's services, read their ENS records and ask them paid questions. lib/mcp/protocol.ts
// speaks the protocol; lib/mcp/tools.ts holds the tools.

import { headers } from 'next/headers';

import { handleMessage } from '@/lib/mcp/protocol';
import { INSTRUCTIONS, queueTools } from '@/lib/mcp/tools';

/** ask_service waits for the answer, like /api/demo: about a minute for bob's research, plus any queue. */
export const maxDuration = 300;

export async function POST(req: Request) {
  const h = await headers();
  const visitor = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local';
  const raw = await req.json().catch(() => undefined);
  const reply = await handleMessage(raw, req.headers.get('mcp-protocol-version'), queueTools(visitor), INSTRUCTIONS);
  if (reply.body === undefined) return new Response(null, { status: reply.status });
  return Response.json(reply.body, { status: reply.status, headers: { 'cache-control': 'no-store' } });
}

/** No server-to-client stream: every answer comes back on its POST. */
export function GET() {
  return new Response('Queue MCP server. POST JSON-RPC here; see /mcp for how to add it to your AI app.', {
    status: 405,
    headers: { allow: 'POST' },
  });
}

export function DELETE() {
  return new Response(null, { status: 405, headers: { allow: 'POST' } });
}

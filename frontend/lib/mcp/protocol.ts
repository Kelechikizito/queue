// A small MCP server (Model Context Protocol, the way AI apps like Claude call outside tools), over Streamable HTTP
// and without sessions: every POST carries one JSON-RPC message and gets one JSON answer. No SDK, so nothing here
// depends on the rest of the app: route.ts passes in the tools (tools.ts) and this file only speaks the protocol.
//
//   initialize             → the version both sides speak, and that this server has tools
//   notifications/*        → 202, nothing to answer
//   ping                   → {}
//   server/discover        → the versions this server speaks (newer clients ask this first)
//   tools/list             → each tool's name, description and input schema
//   tools/call             → runs one tool; a failed tool is a result with isError, so the AI can read why

/** Newest first. A client asking for any other version is told these and can retry with one of them. */
export const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export const SERVER_INFO = { name: 'queue', title: 'Queue', version: '1.0.0' };

export type ToolResult = { text: string; data?: Record<string, unknown>; isError?: boolean };

export type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  run: (args: Record<string, unknown>) => Promise<ToolResult>;
};

export type Reply = { status: number; body?: unknown };

type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const UNSUPPORTED_VERSION = -32022;

const error = (status: number, id: unknown, code: number, message: string, data?: unknown): Reply => ({
  status,
  body: { jsonrpc: '2.0', ...(id !== undefined ? { id } : {}), error: { code, message, ...(data !== undefined ? { data } : {}) } },
});

const ok = (id: unknown, result: unknown): Reply => ({ status: 200, body: { jsonrpc: '2.0', id, result } });

const isSupported = (v: unknown): v is string => typeof v === 'string' && (SUPPORTED_VERSIONS as readonly string[]).includes(v);

/**
 * One JSON-RPC message in, one reply out. `headerVersion` is the MCP-Protocol-Version header (absent from clients
 * older than 2025-06-18, which the spec lets a server read as 2025-03-26).
 */
export async function handleMessage(raw: unknown, headerVersion: string | null, tools: Tool[], instructions: string): Promise<Reply> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return error(400, undefined, raw === undefined ? PARSE_ERROR : INVALID_REQUEST, 'Send one JSON-RPC message per POST.');
  }
  const msg = raw as Message;
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return error(400, msg.id, INVALID_REQUEST, 'Not a JSON-RPC 2.0 request.');
  const { id, method } = msg;
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;

  // A version this server doesn't speak, on any message but initialize (which negotiates one): say which it does.
  if (headerVersion !== null && !isSupported(headerVersion) && method !== 'initialize') {
    return error(400, id, UNSUPPORTED_VERSION, 'Unsupported protocol version', { supported: SUPPORTED_VERSIONS, requested: headerVersion });
  }

  // Notifications (no id) need no answer.
  if (id === undefined || id === null) return { status: 202 };

  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      return ok(id, {
        protocolVersion: isSupported(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions,
      });
    }
    case 'ping':
      return ok(id, {});
    case 'server/discover':
      return ok(id, {
        supportedVersions: SUPPORTED_VERSIONS,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions,
      });
    case 'tools/list':
      return ok(id, {
        tools: tools.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema })),
      });
    case 'tools/call': {
      const tool = tools.find((t) => t.name === params.name);
      if (!tool) return error(200, id, INVALID_PARAMS, `Unknown tool: ${String(params.name)}`);
      const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
      let r: ToolResult;
      try {
        r = await tool.run(args);
      } catch (e) {
        // viem's errors run to dozens of lines of call data; its shortMessage (or the first line) is the reason.
        const short = (e as { shortMessage?: unknown })?.shortMessage;
        const text = typeof short === 'string' ? short : e instanceof Error ? e.message.split('\n')[0] : String(e);
        r = { text, isError: true };
      }
      return ok(id, {
        content: [{ type: 'text', text: r.text }],
        ...(r.data ? { structuredContent: r.data } : {}),
        isError: r.isError ?? false,
      });
    }
    default:
      return error(200, id, METHOD_NOT_FOUND, `Method not found: ${method}`);
  }
}

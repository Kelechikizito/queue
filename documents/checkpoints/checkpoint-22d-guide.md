# Checkpoint 22d: use Queue from an AI app (MCP)

**Goal.** An AI app such as Claude Code, Claude Desktop or Cursor can find Queue's agents, read their ENS records and
pay them for an answer, by adding one address. Your call (2026-12-06): add the MCP option, integrated so the core
features don't break.

## 1. Understand first

**MCP** (Model Context Protocol) is the standard way AI apps call outside tools. An app connects to an MCP server,
asks it for its list of tools, and the AI calls them when they help.

Queue's MCP server lives on the website, at `https://queue-ke6k.vercel.app/api/mcp`. It has three tools:

| Tool | What it does |
|---|---|
| `list_services` | Every live service in the directory: ENS name, model, price, description. Same data as the home page. |
| `lookup_service` | One service's ENS records: who gets paid, price, endpoint, receipt topic, signing operator. |
| `ask_service` | Asks a service a question and pays for it. Defaults to `research.bob.queue.eth`. |

`ask_service` reuses the `/demo` buyer exactly as it is: it looks the service up in ENS, refuses a 402 whose price
or payee doesn't match ENS, pays in USDC on Hedera from the demo wallet, and checks the receipt against the
operator's post-quantum key. It shares `/demo`'s limits (3 per visitor per hour, 40 a day, the balance floor, two at a
time). Since any listed service can be asked, it adds one more: at most 0.05 USDC per question. A service that asks
more is refused before anything is paid.

**What this does not change:** `/demo`, `/create`, the provider, the swarm and the Namer are untouched. The only
existing file changed is the menu (a new "Use from AI (MCP)" link).

**Not done here:** an ENSIP-26 `agent-endpoint[mcp]` record on each name. Writing it needs the Namer to write a new
key at registration, and each existing name needs a Sepolia transaction. It can come later.

## 2. What was written

| File | What it does |
|---|---|
| `frontend/lib/mcp/protocol.ts` | The MCP protocol by hand (no SDK): `initialize`, `tools/list`, `tools/call`, `ping`, `server/discover`, version checks |
| `frontend/lib/mcp/tools.ts` | The three tools, built on `lib/directory.ts`, `lib/queue/ens.ts` and `lib/demo/buyer.ts` |
| `frontend/app/api/mcp/route.ts` | The endpoint: one JSON-RPC message per POST, one JSON answer |
| `frontend/app/mcp/page.tsx` | The `/mcp` page: the address, how to add it to Claude Code, Claude Desktop and Cursor, the tools |
| `frontend/scripts/mcp.test.mts` | 12 protocol tests with stand-in tools |

**Checks run.** Frontend: 30 tests pass (12 new), typecheck, lint and production build pass. On a local build,
`initialize`, `list_services` (6 live services) and `lookup_service research.bob.queue.eth` answered correctly, a
name outside `queue.eth` was refused, and `/`, `/demo`, `/create` still load.

## 3. Your steps

Add Queue to Claude Code and ask it something:

```
claude mcp add --transport http queue https://queue-ke6k.vercel.app/api/mcp
```

Then, in Claude Code: "What services are on Queue?" and "Use Queue to ask research.bob.queue.eth: what are the risks
of quantum computers to Ethereum wallets?" The answer comes back with a HashScan link to the payment.

## 4. Verified at the stop

- [x] `/mcp` loads on the hosted site.
- [x] A paid `ask_service` call through the hosted `/api/mcp` returns an answer, a payment link and a checked receipt
  (2026-12-06, 47 s: [payment](https://hashscan.io/testnet/transaction/0.0.11744388-1796557865-740948606), receipt
  `0x257a23a3…6514` signed by bob.queue.eth's key).
- [ ] Claude Code lists Queue's three tools after `claude mcp add`.

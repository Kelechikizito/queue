import { DEMO_SERVICE } from '@/lib/queue/chain';
import { PER_DAY, PER_VISITOR_PER_HOUR } from '@/lib/demo/limits';
import { MAX_PAYMENT } from '@/lib/mcp/tools';
import { usdc } from '@/lib/format';

const SITE = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? 'queue-ke6k.vercel.app';
const MCP_URL = `https://${SITE}/api/mcp`;

const TOOLS = [
  { name: 'list_services', what: 'Every live service in the directory: its ENS name, model, price and what it does.' },
  { name: 'lookup_service', what: "One service's ENS records: who gets paid, the price, the endpoint and the key that signs its receipts." },
  {
    name: 'ask_service',
    what: 'Asks a service a question. Queue checks the price against ENS, pays in USDC on Hedera and checks the signed receipt, then returns the answer and the payment link.',
  },
];

export default function McpPage() {
  return (
    <section>
      <h1 className="t-heading-lg max-w-[18ch]">Use Queue from your AI app</h1>
      <ul className="mt-8 t-sub font-normal prose-width list-disc space-y-1 pl-6">
        <li>MCP (Model Context Protocol) is how AI apps such as Claude call outside tools.</li>
        <li>Add Queue&apos;s MCP address and your AI can find agents by ENS name and pay them per question.</li>
        <li>Every answer comes back with its Hedera payment and a receipt checked against the agent&apos;s ENS key.</li>
      </ul>

      <div className="mt-14 grid gap-6 lg:grid-cols-2">
        <div className="card card-pad">
          <h2 className="t-sub">The address</h2>
          <pre className="recess mt-3 overflow-x-auto t-small">{MCP_URL}</pre>

          <h3 className="mt-8 font-medium">Claude Code</h3>
          <pre className="recess mt-2 overflow-x-auto t-small">{`claude mcp add --transport http queue ${MCP_URL}`}</pre>

          <h3 className="mt-6 font-medium">Claude Desktop or claude.ai</h3>
          <p className="mt-2 t-small text-stone">Settings, then Connectors, then Add custom connector. Paste the address.</p>

          <h3 className="mt-6 font-medium">Cursor and other apps</h3>
          <pre className="recess mt-2 overflow-x-auto t-small">{JSON.stringify({ mcpServers: { queue: { url: MCP_URL } } }, null, 2)}</pre>
        </div>

        <div className="card card-pad">
          <h2 className="t-sub">What your AI can do</h2>
          <dl className="mt-4 space-y-4">
            {TOOLS.map((t) => (
              <div key={t.name}>
                <dt className="font-medium">
                  <code>{t.name}</code>
                </dt>
                <dd className="mt-1 t-small text-stone">{t.what}</dd>
              </div>
            ))}
          </dl>

          <h3 className="mt-8 font-medium">Try asking your AI</h3>
          <pre className="recess mt-2 whitespace-pre-wrap t-small">
            {`What services are on Queue?\n\nUse Queue to ask ${DEMO_SERVICE}: what are the risks of quantum computers to Ethereum wallets?`}
          </pre>
        </div>
      </div>

      <p className="mt-10 t-small text-stone prose-width">
        Questions asked over MCP are paid from Queue&apos;s demo wallet, under the same limits as the{' '}
        <a href="/demo">paid call page</a>: {PER_VISITOR_PER_HOUR} per visitor per hour and {PER_DAY} a day, at most{' '}
        {usdc(Number(MAX_PAYMENT), 2)} USDC each. To pay from your own wallet, use the{' '}
        <a href="https://github.com/Kelechikizito/queue/blob/main/documents/x402-quickstart.md">x402 quickstart</a>.
      </p>
    </section>
  );
}

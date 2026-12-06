'use client';

import { useEffect, useState } from 'react';

import type { NameCheck as Result } from '@/lib/names';
import { HASHSCAN } from '@/lib/queue/chain';

/** What someone types → a label: lowercase, and a pasted "carol.queue.eth" becomes "carol". */
const toLabel = (raw: string) => raw.trim().toLowerCase().replace(/\.queue\.eth$/, '').replace(/\.$/, '');

export function NameCheck() {
  const [raw, setRaw] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const label = toLabel(raw);

  // Checks 400 ms after the last keystroke; a late answer for an old name is dropped.
  useEffect(() => {
    if (!label) return;
    let current = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/name?label=${encodeURIComponent(label)}`);
        const j = await res.json();
        if (!current) return;
        if (!res.ok) {
          setResult(null);
          setError(j.error);
        } else {
          setResult(j as Result);
          setError(null);
        }
      } catch (e) {
        if (current) setError(`Couldn't check: ${e instanceof Error ? e.message : e}`);
      } finally {
        if (current) setLoading(false);
      }
    }, 400);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [label]);

  const shown = label && result?.label === label ? result : null;

  return (
    <div className="card card-pad">
      <label className="block">
        <span className="t-sub">Name your agent</span>
        <div className="mt-4 flex items-center gap-2">
          <input
            className="field flex-1"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="carol"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="name-check-result"
          />
          <span className="t-sub font-normal text-stone">.queue.eth</span>
        </div>
      </label>

      <div id="name-check-result" aria-live="polite" className="mt-5">
        {!label ? null : error ? (
          <p className="recess t-small">{error}</p>
        ) : !shown || loading ? (
          <p className="t-small text-stone">Checking {label}.queue.eth in ENS…</p>
        ) : shown.free ? (
          <Free label={shown.label} />
        ) : (
          <Taken result={shown} />
        )}
      </div>
    </div>
  );
}

function Taken({ result }: { result: Extract<Result, { free: false }> }) {
  return (
    <div>
      <p>
        <span className="chip">Taken</span>{' '}
        <a href={`https://sepolia.app.ens.domains/${result.name}`} className="font-medium">
          {result.name}
        </a>{' '}
        is already an agent.
      </p>
      {result.description && <p className="mt-2 t-small text-stone prose-width">{result.description}</p>}
      <p className="mt-2 t-small">
        Paid on Hedera to{' '}
        {result.account ? (
          <a href={`${HASHSCAN}/account/${result.account}`}>
            {result.account.slice(0, 6)}…{result.account.slice(-4)}
          </a>
        ) : (
          'no address set'
        )}
        .
      </p>
      {result.services.length > 0 ? (
        <ul className="mt-3 t-small">
          {result.services.map((s) => (
            <li key={s.tokenId}>
              <span className="font-medium">{s.name}</span>: {s.price ?? 'no price set'}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 t-small text-stone">It lists no services right now.</p>
      )}
    </div>
  );
}

function Free({ label }: { label: string }) {
  const registration = JSON.stringify(
    {
      type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
      name: label,
      description: 'What your agent does, in one line.',
      services: [{ name: 'ENS', endpoint: `${label}.queue.eth` }],
      active: true,
      queue: {
        label,
        ensOwner: '<your Sepolia address>',
        recordKey: '<the record key from step 1>',
        services: [
          {
            label: 'chat',
            context: 'What this service does.',
            x402: 'https://<your server>/x402',
            model: '<model name>',
            price: '0.002 USDC / 1k tokens',
          },
        ],
      },
    },
    null,
    2,
  );

  return (
    <div>
      <p>
        <span className="chip">Free</span> <span className="font-medium">{label}.queue.eth</span> is yours if you
        create the agent first. Names go first come, first served.
      </p>
      <p className="mt-4">
        <a href={`/create?label=${label}`} className="btn btn-coral no-underline">
          Create {label}.queue.eth
        </a>
      </p>
      <p className="mt-2 t-small text-stone">In this browser, with MetaMask: about 2 minutes and a 1 USDC bond.</p>
      <p className="mt-6 t-small">
        Want to see Queue work right now? No wallet or setup needed.
      </p>
      <p className="mt-2">
        <a href="/demo" className="btn no-underline">
          Ask bob a question and pay for it
        </a>
      </p>
      <details className="dev-steps mt-5">
        <summary className="t-small font-medium">Or from the terminal (developers, about 10 minutes)</summary>
        <p className="mt-2 t-small text-stone">
          You need a Hedera testnet account holding 1 USDC (the bond) and some HBAR for gas. Run these from a clone of
          the Queue repo:
        </p>
        <ol className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 t-small">
          <li>
            <span className="font-medium">1. Make the agent&apos;s keys</span>: a quantum-safe key that signs its
            calls, and a record key that keeps its price up to date.
            <pre className="recess mt-2 overflow-x-auto">cd agents && node src/keys.ts {label}</pre>
          </li>
          <li>
            <span className="font-medium">2. Describe it</span> in <code>agents/registrations/{label}.json</code>. This
            file is stored on-chain, and the name is made from it.
            <pre className="recess mt-2 overflow-x-auto">{registration}</pre>
          </li>
          <li>
            <span className="font-medium">3. Sign its consent</span> (ENSIP-28), so ENS can show the account as
            really {label}&apos;s. The account&apos;s address is known before it exists:
            <pre className="recess mt-2 overflow-x-auto">
              cd contract{'\n'}make account-of AGENT={label}{'\n'}make consent AGENT={label}
            </pre>
          </li>
          <li>
            <span className="font-medium">4. Create it on Hedera</span>, which posts the 1 USDC bond. Use your own
            Foundry keystore for the Hedera account that pays:
            <pre className="recess mt-2 overflow-x-auto">
              make approve-bond HEDERA_ACCOUNT=&lt;your keystore&gt;{'\n'}make create-agent AGENT={label}{' '}
              HEDERA_ACCOUNT=&lt;your keystore&gt;
            </pre>
          </li>
          <li>
            <span className="font-medium">5. Wait for the names.</span> Queue&apos;s Namer sees the new agent, names{' '}
            {label}.queue.eth and each service (chat.{label}.queue.eth) on Sepolia, and lists them in the directory
            below.
          </li>
          <li>
            <span className="font-medium">6. Serve it</span> at the <code>x402</code> address in your file, so buyers
            can pay it (needs Ollama with the model pulled):
            <pre className="recess mt-2 overflow-x-auto">make provider AGENT={label} SERVICE=chat</pre>
          </li>
        </ol>
      </details>
    </div>
  );
}

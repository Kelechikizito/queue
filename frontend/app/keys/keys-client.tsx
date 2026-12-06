'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import type { Kit } from '@/lib/create/agent';
import { decodeLocked, fromBase64, sameBytes, unlockKit, type LockedKit } from '@/lib/vault/format';
import { passkeySecret } from '@/lib/vault/passkey';

type VaultReply = { label: string; ensKey: string | null; kits: { record: string; sequence: number; at: string }[]; error?: string };
type Opened = { kit: Kit; sequence: number; ensKey: string | null };

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

const short = (hex: string) => `${hex.slice(0, 10)}…${hex.slice(-8)}`;

export function KeysClient() {
  const [label, setLabel] = useState((useSearchParams().get('label') ?? '').trim().toLowerCase());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [reveal, setReveal] = useState(false);

  const name = label.replace(/\.queue\.eth$/, '');

  async function open() {
    setMsg(null);
    setOpened(null);
    setReveal(false);
    setBusy(true);
    try {
      const res = await fetch(`/api/vault?label=${encodeURIComponent(name)}`, { cache: 'no-store' });
      const j = (await res.json()) as VaultReply;
      if (!res.ok) throw new Error(j.error ?? `the vault answered ${res.status}`);
      const kits = j.kits
        .map((k) => ({ locked: decodeLocked(fromBase64(k.record)), sequence: k.sequence }))
        .filter((k): k is { locked: LockedKit; sequence: number } => k.locked !== null);
      if (!kits.length) throw new Error(`No saved keys for ${name}.queue.eth. Keys are saved when an agent is created on /create.`);

      // The person picks one of their passkeys; the newest kit it locked is opened.
      const { credentialId, secret } = await passkeySecret(kits.map((k) => k.locked.credentialId));
      const mine = kits.filter((k) => sameBytes(k.locked.credentialId, credentialId)).at(-1);
      if (!mine) throw new Error(`That passkey didn't lock any keys for ${name}.queue.eth.`);
      const kit = (await unlockKit(mine.locked, secret)) as Kit;
      if (kit?.kind !== 'queue-agent-kit/v1' || kit.label !== name) throw new Error('The unlocked file is not this agent’s kit.');
      setOpened({ kit, sequence: mine.sequence, ensKey: j.ensKey });
    } catch (e) {
      const n = (e as { name?: string })?.name;
      setMsg(n === 'NotAllowedError' ? 'The passkey was cancelled or timed out. Try again.' : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const ensMatch = opened && opened.ensKey ? opened.ensKey.toLowerCase() === opened.kit.agent.publicKey.toLowerCase() : null;

  return (
    <div className="mt-14 grid gap-10 lg:grid-cols-[1fr_26rem]">
      <div className="card card-pad">
        <h2 className="t-sub">Open the keys</h2>
        <label className="mt-4 block">
          <span className="t-small font-medium">Agent name</span>
          <div className="mt-1 flex items-center gap-2">
            <input
              className="field flex-1"
              value={label}
              onChange={(e) => (setLabel(e.target.value.trim().toLowerCase()), setOpened(null))}
              placeholder="carol"
              spellCheck={false}
            />
            <span className="t-small text-stone">.queue.eth</span>
          </div>
        </label>
        <button type="button" className="btn mt-4" onClick={open} disabled={busy || !LABEL.test(name)}>
          {busy ? 'Opening… follow your passkey prompt' : 'Open with my passkey'}
        </button>
        {msg && <p className="recess mt-3 t-small">{msg}</p>}
      </div>

      {opened && (
        <div className="card card-pad receipt t-small">
          <div className="flex items-center justify-between">
            <span className="t-sub">{opened.kit.label}.queue.eth</span>
            <span className="chip">Unlocked</span>
          </div>
          <hr />
          <div className="receipt-line"><span>Agent key (public)</span><span>{short(opened.kit.agent.publicKey)}</span></div>
          <div className="receipt-line"><span>Record key</span><span>{short(opened.kit.record.address)}</span></div>
          <div className="receipt-line"><span>Saved as</span><span>message {opened.sequence}</span></div>
          <p className="mt-3">
            {ensMatch === true && '✓ The agent key matches the one in its ENS name.'}
            {ensMatch === false && 'These keys are not the ones its ENS name lists: they may be from an earlier attempt that was never created.'}
            {ensMatch === null && "Its ENS name doesn't list a key yet: the agent may not be named yet."}
          </p>
          <hr />
          <button type="button" className="btn mt-2" onClick={() => download(`queue-agent-${opened.kit.label}.json`, opened.kit)}>
            Download the kit
          </button>
          <button type="button" className="mt-3 block underline" onClick={() => setReveal((r) => !r)}>
            {reveal ? 'Hide the secret keys' : 'Show the secret keys'}
          </button>
          {reveal && (
            <div className="mt-3 space-y-3">
              <p className="text-stone">Anyone who sees these can act as your agent. Don&apos;t share or screenshot them.</p>
              <div>
                <span className="font-medium">Agent secret key (SLH-DSA)</span>
                <pre className="recess mt-1 whitespace-pre-wrap break-all">{opened.kit.agent.secretKey}</pre>
              </div>
              <div>
                <span className="font-medium">Record key</span>
                <pre className="recess mt-1 whitespace-pre-wrap break-all">{opened.kit.record.privateKey}</pre>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

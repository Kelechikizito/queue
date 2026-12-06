'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatEther, parseAbi, type Address, type Hash } from 'viem';

import {
  agentConsentDigest,
  BOND_MANAGER,
  buildRegistration,
  erc20Abi,
  factoryAbi,
  isLabel,
  MIN_BOND,
  NO_GUARDIAN,
  POLICY,
  toDataUri,
  type Draft,
  type Registration,
} from '@/lib/create/agent';
import { kitOf, makeKeys, signConsent, type NewKeys } from '@/lib/create/keys';
import type { NameCheck } from '@/lib/names';
import { FACTORY, HASHSCAN, USDC_HEDERA } from '@/lib/queue/chain';
import { parsePrice } from '@/lib/queue/price';
import * as metamask from '@/lib/wallet/metamask';

type ServiceForm = { label: string; context: string; model: string; amount: string; per: '1k tokens' | 'call'; x402: string };

type Sent = { what: string; link: string };
const associateAbi = parseAbi(['function associate() returns (uint256)']);

const blankService = (): ServiceForm => ({ label: 'chat', context: '', model: '', amount: '0.002', per: '1k tokens', x402: '' });

/** The four things that happen on chain, in order. */
const CHECKS = [
  { key: 'consent', label: "Sign the account's consent with the agent's quantum-safe key; Queue checks it on Hedera" },
  { key: 'approve', label: 'Let the bond manager take the 1 USDC bond (MetaMask)' },
  { key: 'create', label: "Create the agent's account on Hedera and post the bond (MetaMask)" },
  { key: 'named', label: 'The Namer names it and each service in ENS, and lists them in the directory' },
] as const;
type CheckKey = (typeof CHECKS)[number]['key'];
type Done = { key: CheckKey; note?: string; links?: { label: string; href: string }[] };

/** Why the form can't be used yet, or null. */
function problemOf(label: string, description: string, services: ServiceForm[]): string | null {
  if (!isLabel(label)) return 'Pick a name: lowercase letters, digits and hyphens.';
  if (!description.trim()) return 'Say in one line what your agent does.';
  if (services.length === 0) return 'List at least one service.';
  const seen = new Set<string>();
  for (const s of services) {
    if (!isLabel(s.label)) return `Service name "${s.label}": lowercase letters, digits and hyphens.`;
    if (seen.has(s.label)) return `Two services are called ${s.label}.`;
    seen.add(s.label);
    if (!s.context.trim()) return `Say what ${s.label} does.`;
    if (!/^https?:\/\/\S+$/.test(s.x402.trim())) return `${s.label} needs the address buyers call (http… or https…).`;
    try {
      parsePrice(`${s.amount.trim()} USDC / ${s.per}`);
    } catch {
      return `${s.label}'s price must be a number of USDC above zero, at most 6 decimals.`;
    }
  }
  return null;
}

function toDraft(label: string, description: string, services: ServiceForm[]): Draft {
  return {
    label,
    description: description.trim(),
    services: services.map((s) => ({
      label: s.label,
      context: s.context.trim(),
      x402: s.x402.trim(),
      ...(s.model.trim() ? { model: s.model.trim() } : {}),
      price: `${s.amount.trim()} USDC / ${s.per}`,
    })),
  };
}

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** The most specific reason in a viem error chain: an RPC's own message rather than "unknown RPC error". */
const errorText = (e: unknown): string => {
  if (!(e instanceof Error)) return String(e);
  const first = ((e as { shortMessage?: string }).shortMessage ?? e.message).split('\n')[0];
  let inner: unknown = e;
  let details: string | undefined;
  while (inner instanceof Error) {
    details = (inner as { details?: string }).details ?? details;
    inner = inner.cause;
  }
  return details && !first.includes(details) ? `${first} (${details})` : first;
};

export function CreateClient() {
  const [label, setLabel] = useState((useSearchParams().get('label') ?? '').trim().toLowerCase());
  const [description, setDescription] = useState('');
  const [services, setServices] = useState<ServiceForm[]>([blankService()]);
  const [nameState, setNameState] = useState<'unknown' | 'checking' | 'free' | 'taken'>('unknown');

  const [address, setAddress] = useState<Address | null>(null);
  const [balances, setBalances] = useState<{ hbar: bigint; usdc: bigint } | null>(null);
  const [walletMsg, setWalletMsg] = useState<string | null>(null);

  const [keys, setKeys] = useState<NewKeys | null>(null);
  const [registration, setRegistration] = useState<Registration | null>(null);
  const [saved, setSaved] = useState(false);

  const [running, setRunning] = useState(false);
  const [done, setDone] = useState<Done[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [account, setAccount] = useState<Address | null>(null);
  const [funding, setFunding] = useState(false);
  const [fundNote, setFundNote] = useState<{ text: string; sent: Sent[] } | null>(null);

  const locked = keys !== null;
  const problem = problemOf(label, description, services);

  // Is the name free? Checked 400 ms after the last keystroke, like the home page.
  useEffect(() => {
    if (!isLabel(label)) return;
    let current = true;
    const t = setTimeout(async () => {
      setNameState('checking');
      const r = (await fetch(`/api/name?label=${label}`).then((x) => x.json()).catch(() => null)) as NameCheck | null;
      if (current) setNameState(!r || !('free' in r) ? 'unknown' : r.free ? 'free' : 'taken');
    }, 400);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [label]);

  // A different account or network in MetaMask: start the wallet step again.
  useEffect(() => metamask.onChange(() => !running && !locked && (setAddress(null), setBalances(null))), [running, locked]);

  async function readBalances(a: Address) {
    const { publicClient } = metamask.clients(a);
    const [hbar, usdc] = await Promise.all([
      publicClient.getBalance({ address: a }),
      publicClient.readContract({ address: USDC_HEDERA, abi: erc20Abi, functionName: 'balanceOf', args: [a] }).catch(() => 0n),
    ]);
    setBalances({ hbar, usdc });
  }

  /** The faucet: HBAR first (it can create the address's Hedera account), then USDC once MetaMask has linked it. */
  async function getFunds() {
    if (!address) return;
    setFunding(true);
    setWalletMsg(null);
    setFundNote(null);
    try {
      const ask = async () => {
        const res = await fetch('/api/create/faucet', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address }) });
        const j = (await res.json()) as { error?: string; sent?: Sent[]; needsLink?: boolean };
        if (!res.ok) throw new Error(j.error ?? `The server answered ${res.status}.`);
        return { sent: j.sent ?? [], needsLink: !!j.needsLink };
      };
      let r = await ask();
      const sent = [...r.sent];
      if (r.needsLink) {
        // USDC on Hedera only reaches an address that linked it; only the address itself can (HIP-719).
        setFundNote({ text: 'Approve "link USDC" in MetaMask…', sent });
        const { publicClient, wallet, fees } = metamask.clients(address);
        const hash = await wallet.writeContract({ address: USDC_HEDERA, abi: associateAbi, functionName: 'associate', gas: 1_000_000n, ...(await fees()) });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== 'success') throw new Error(`Linking USDC failed: ${hash}`);
        for (let i = 0; i < 8 && r.needsLink; i++) {
          await new Promise((res) => setTimeout(res, 3_000)); // the mirror node sees the link a few seconds later
          r = await ask();
          sent.push(...r.sent);
        }
        if (r.needsLink) throw new Error('USDC is linked, but Hedera has not shown it yet. Press the button again in a minute.');
      }
      setFundNote({ text: sent.length ? `Sent ${sent.map((x) => x.what).join(' and ')}.` : 'This address already has what it needs.', sent });
      await readBalances(address);
    } catch (e) {
      setWalletMsg(errorText(e));
    } finally {
      setFunding(false);
    }
  }

  async function connectWallet() {
    setWalletMsg(null);
    try {
      const a = await metamask.connect();
      setAddress(a);
      await readBalances(a);
    } catch (e) {
      setWalletMsg(errorText(e));
    }
  }

  async function makeKit() {
    if (!address || problem) return;
    setWalletMsg(null);
    await new Promise((r) => setTimeout(r, 30)); // let the button show it's busy: key generation takes a moment
    const k = makeKeys();
    const reg = buildRegistration(toDraft(label, description, services), address, k.record.address as Address);
    setKeys(k);
    setRegistration(reg);
    download(`queue-agent-${label}.json`, kitOf(k, reg));
  }

  function discardKit() {
    setKeys(null);
    setRegistration(null);
    setSaved(false);
    setDone([]);
    setFailed(null);
  }

  const mark = (d: Done) => setDone((x) => [...x.filter((y) => y.key !== d.key), d]);

  async function create() {
    if (!address || !keys || !registration) return;
    setRunning(true);
    setFailed(null);
    const { publicClient, wallet, fees } = metamask.clients(address);
    const uri = toDataUri(registration);
    const pk = keys.agent.publicKey;
    try {
      const predicted = (await publicClient.readContract({
        address: FACTORY,
        abi: factoryAbi,
        functionName: 'accountOf',
        args: [address, pk, uri, POLICY, NO_GUARDIAN],
      })) as Address;
      setAccount(predicted);
      const exists = !!(await publicClient.getCode({ address: predicted }))?.length;

      // 1. The consent, before the account exists: signed here, checked on Hedera by Queue's relay.
      if (!exists && !done.some((d) => d.key === 'consent')) {
        await new Promise((r) => setTimeout(r, 30));
        const signature = signConsent(keys.agent.secretKey, agentConsentDigest(label, predicted));
        const res = await fetch('/api/create/consent', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ uri, pk, sender: address, signature }),
        });
        const j = (await res.json()) as { error?: string; steps?: { hash: Hash; link: string }[] };
        if (!res.ok) throw new Error(j.error ?? `The server answered ${res.status}.`);
        mark({
          key: 'consent',
          note: j.steps?.length ? `checked in ${j.steps.length} steps` : 'already checked',
          links: j.steps?.map((s, i) => ({ label: `step ${i + 1}`, href: s.link })),
        });
      }

      // 2. The bond: the bond manager may take 1 USDC from this wallet.
      if (!exists) {
        const allowance = (await publicClient.readContract({ address: USDC_HEDERA, abi: erc20Abi, functionName: 'allowance', args: [address, BOND_MANAGER] })) as bigint;
        if (allowance < MIN_BOND) {
          const hash = await wallet.writeContract({ address: USDC_HEDERA, abi: erc20Abi, functionName: 'approve', args: [BOND_MANAGER, MIN_BOND], gas: 1_000_000n, ...(await fees()) });
          const r = await publicClient.waitForTransactionReceipt({ hash });
          if (r.status !== 'success') throw new Error(`The approval failed: ${hash}`);
          mark({ key: 'approve', links: [{ label: 'approval', href: `${HASHSCAN}/transaction/${hash}` }] });
        } else {
          mark({ key: 'approve', note: 'already approved' });
        }

        // 3. The account: the factory makes it, registers it in ERC-8004 and takes the bond.
        const call = { address: FACTORY, abi: factoryAbi, functionName: 'create', args: [pk, uri, MIN_BOND, POLICY, NO_GUARDIAN] } as const;
        const estimate = await publicClient.estimateContractGas({ ...call, account: address });
        const hash = await wallet.writeContract({ ...call, gas: (estimate * 5n) / 4n, ...(await fees()) });
        const r = await publicClient.waitForTransactionReceipt({ hash });
        if (r.status !== 'success') throw new Error(`Creating the agent failed: ${hash}`);
        mark({ key: 'create', links: [{ label: 'creation', href: `${HASHSCAN}/transaction/${hash}` }, { label: 'account', href: `${HASHSCAN}/contract/${predicted}` }] });
      } else {
        mark({ key: 'approve', note: 'done earlier' });
        mark({ key: 'create', note: 'the account already exists', links: [{ label: 'account', href: `${HASHSCAN}/contract/${predicted}` }] });
      }

      // 4. The Namer: it sees the new agent on Hedera and names it on Sepolia, usually within a minute.
      for (let i = 0; i < 60; i++) {
        const r = (await fetch(`/api/name?label=${label}`).then((x) => x.json()).catch(() => null)) as NameCheck | null;
        if (r && 'free' in r && !r.free && r.services.length >= registration.queue.services.length) {
          mark({
            key: 'named',
            note: [`${label}.queue.eth`, ...r.services.map((s) => s.name)].join(', '),
            links: [{ label: 'in the ENS app', href: `https://sepolia.app.ens.domains/${label}.queue.eth` }, { label: 'directory', href: '/' }],
          });
          return;
        }
        await new Promise((res) => setTimeout(res, 5_000));
      }
      throw new Error('The account exists, but the names have not appeared after 5 minutes. The Namer may be down: check again later.');
    } catch (e) {
      setFailed(errorText(e));
    } finally {
      setRunning(false);
      readBalances(address).catch(() => {});
    }
  }

  const doneOf = (k: CheckKey) => done.find((d) => d.key === k);
  const firstOpen = CHECKS.findIndex((c) => !doneOf(c.key));
  const named = doneOf('named');
  const lowUsdc = balances !== null && balances.usdc < MIN_BOND;
  const lowHbar = balances !== null && balances.hbar < 10n ** 18n * 3n;

  return (
    <div className="mt-14 grid gap-10 lg:grid-cols-[1fr_26rem]">
      <div className="space-y-10">
        {/* 1. What it is */}
        <fieldset className="card card-pad" disabled={locked}>
          <legend className="sr-only">Your agent</legend>
          <h2 className="t-sub">1. Your agent</h2>
          <label className="mt-4 block">
            <span className="t-small text-stone">Name</span>
            <div className="mt-1 flex items-center gap-2">
              <input className="field flex-1" value={label} onChange={(e) => setLabel(e.target.value.trim().toLowerCase())} placeholder="carol" spellCheck={false} />
              <span className="text-stone">.queue.eth</span>
            </div>
            <span className="mt-1 block t-small" aria-live="polite">
              {nameState === 'checking' ? 'Checking…' : nameState === 'free' ? <span className="chip">Free</span> : nameState === 'taken' ? 'Taken: pick another name.' : ''}
            </span>
          </label>
          <label className="mt-4 block">
            <span className="t-small text-stone">What it does, in one line</span>
            <input className="field mt-1 w-full" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Fast chat answers from an open-weight model." />
          </label>

          <h3 className="mt-8 t-small font-medium">Services it sells</h3>
          {services.map((s, i) => {
            const set = (p: Partial<ServiceForm>) => setServices((all) => all.map((x, j) => (j === i ? { ...x, ...p } : x)));
            return (
              <div key={i} className="recess mt-3 grid gap-3 sm:grid-cols-2">
                <label>
                  <span className="t-small text-stone">Service name</span>
                  <div className="mt-1 flex items-center gap-1">
                    <input className="field w-full" value={s.label} onChange={(e) => set({ label: e.target.value.trim().toLowerCase() })} spellCheck={false} />
                    <span className="t-small text-stone whitespace-nowrap">.{label || '…'}.queue.eth</span>
                  </div>
                </label>
                <label>
                  <span className="t-small text-stone">Model (optional)</span>
                  <input className="field mt-1 w-full" value={s.model} onChange={(e) => set({ model: e.target.value })} placeholder="llama3.2:3b" />
                </label>
                <label className="sm:col-span-2">
                  <span className="t-small text-stone">What it does</span>
                  <input className="field mt-1 w-full" value={s.context} onChange={(e) => set({ context: e.target.value })} placeholder="Llama 3.2 3B through Ollama, temperature 0, fixed seed." />
                </label>
                <label>
                  <span className="t-small text-stone">Price (USDC)</span>
                  <div className="mt-1 flex gap-2">
                    <input className="field w-28" value={s.amount} onChange={(e) => set({ amount: e.target.value })} inputMode="decimal" />
                    <select className="field" value={s.per} onChange={(e) => set({ per: e.target.value as ServiceForm['per'] })}>
                      <option value="1k tokens">per 1k tokens</option>
                      <option value="call">per call</option>
                    </select>
                  </div>
                </label>
                <label>
                  <span className="t-small text-stone">Where buyers call it (x402)</span>
                  <input className="field mt-1 w-full" value={s.x402} onChange={(e) => set({ x402: e.target.value })} placeholder="https://your-name.ngrok-free.app/x402" spellCheck={false} />
                  <span className="mt-1 block t-small text-stone">
                    Public: your free ngrok domain, and make node opens the tunnel. Just testing: http://localhost:4024/x402.
                  </span>
                </label>
                {services.length > 1 && (
                  <button type="button" className="t-small underline text-left" onClick={() => setServices((all) => all.filter((_, j) => j !== i))}>
                    Remove this service
                  </button>
                )}
              </div>
            );
          })}
          <button type="button" className="btn-plain mt-3 t-small underline" onClick={() => setServices((all) => [...all, { ...blankService(), label: '' }])}>
            Add another service
          </button>
          <p className="mt-4 t-small text-stone">
            Services are fixed once the agent is created: the account&apos;s address is made from this list.
          </p>
        </fieldset>

        {/* 2. The wallet */}
        <div className="card card-pad">
          <h2 className="t-sub">2. Your wallet</h2>
          <p className="mt-2 t-small text-stone prose-width">
            MetaMask on Hedera testnet. It pays the 1 USDC bond and the gas to create the agent (a few HBAR), and the
            same address owns the name on Sepolia. Queue pays for checking the consent.
          </p>
          {address ? (
            <div className="mt-4 t-small">
              <p>
                Connected: <a href={`${HASHSCAN}/account/${address}`}>{address.slice(0, 6)}…{address.slice(-4)}</a>
              </p>
              {balances && (
                <p className="mt-1">
                  {Number(formatEther(balances.hbar)).toFixed(2)} HBAR, {(Number(balances.usdc) / 1e6).toFixed(2)} USDC
                </p>
              )}
              {(lowUsdc || lowHbar) && (
                <div className="recess mt-3">
                  <p>
                    {lowUsdc && lowHbar
                      ? 'This address needs 1 USDC for the bond and a few HBAR for gas.'
                      : lowUsdc
                        ? 'This address needs 1 USDC for the bond.'
                        : 'This address needs a few HBAR for gas.'}{' '}
                    Queue&apos;s testnet faucet can send them: 5 HBAR and 1 USDC, once per address. Testnet money, so the
                    bond isn&apos;t real stake.
                  </p>
                  <button type="button" className="btn mt-3" onClick={getFunds} disabled={funding}>
                    {funding ? 'Sending…' : 'Get test funds'}
                  </button>
                </div>
              )}
              {fundNote && (
                <p className="mt-2">
                  {fundNote.text}{' '}
                  {fundNote.sent.map((x, i) => (
                    <span key={x.link}>
                      {i > 0 && ' · '}
                      <a href={x.link}>{x.what}</a>
                    </span>
                  ))}
                </p>
              )}
            </div>
          ) : (
            <button type="button" className="btn mt-4" onClick={connectWallet}>
              Connect MetaMask
            </button>
          )}
          {walletMsg && <p className="recess mt-3 t-small">{walletMsg}</p>}
        </div>

        {/* 3. The keys */}
        <div className="card card-pad">
          <h2 className="t-sub">3. Its keys</h2>
          <p className="mt-2 t-small text-stone prose-width">
            Made here, in your browser: a quantum-safe key that signs everything the agent&apos;s account does, and a
            record key that keeps its price up to date. They download as one file, your agent kit. Nobody else has a
            copy, so keep it safe: without it the agent can&apos;t serve or spend.
          </p>
          {!keys ? (
            <button type="button" className="btn mt-4" onClick={makeKit} disabled={!!problem || !address || nameState === 'taken'}>
              Make the keys and download the kit
            </button>
          ) : (
            <div className="mt-4 t-small">
              <p>
                Downloaded <code>queue-agent-{label}.json</code>.{' '}
                <button type="button" className="underline" onClick={() => download(`queue-agent-${label}.json`, kitOf(keys, registration!))}>
                  Download again
                </button>
                {!running && !doneOf('consent') && (
                  <>
                    {' · '}
                    <button type="button" className="underline" onClick={discardKit}>
                      Edit the agent (new keys)
                    </button>
                  </>
                )}
              </p>
              <label className="mt-3 flex items-center gap-2">
                <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
                I saved the kit somewhere safe.
              </label>
            </div>
          )}
          {!keys && (problem || !address) && <p className="mt-3 t-small text-stone">{problem ?? 'Connect your wallet first.'}</p>}
        </div>

        {/* 4. Create */}
        <div className="card card-pad">
          <h2 className="t-sub">4. Create it</h2>
          <button className="btn btn-action mt-4" onClick={create} disabled={!keys || !saved || running || !!named || lowUsdc || nameState === 'taken'}>
            {running ? 'Creating… approve in MetaMask when asked' : named ? 'Created' : `Create ${label || 'your agent'}.queue.eth`}
          </button>
          <ol className="mt-8 space-y-4" aria-live="polite">
            {CHECKS.map((c, i) => {
              const d = doneOf(c.key);
              const stopped = failed && i === firstOpen;
              return (
                <li key={c.key} className="flex gap-3">
                  <span className="step-dot mt-0.5" data-state={d ? 'done' : stopped ? 'stopped' : 'waiting'} aria-hidden>
                    {d ? '✓' : stopped ? '✕' : i + 1}
                  </span>
                  <span className={d ? '' : 'text-stone'}>
                    {c.label}
                    {d?.note && <span className="block t-small text-stone">{d.note}</span>}
                    {d?.links && (
                      <span className="block t-small">
                        {d.links.map((l, j) => (
                          <span key={l.href}>
                            {j > 0 && ' · '}
                            <a href={l.href}>{l.label}</a>
                          </span>
                        ))}
                      </span>
                    )}
                    {running && !d && i === firstOpen && c.key === 'consent' && <span className="block t-small">Signing and checking on Hedera: about 30 seconds.</span>}
                    {running && !d && i === firstOpen && c.key === 'named' && <span className="block t-small">Waiting for the Namer: usually under a minute.</span>}
                    {stopped && <span className="recess mt-2 block t-small text-ink">{failed}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
          {failed && !running && <p className="mt-4 t-small text-stone">Fix what it says and press Create again: finished steps are skipped.</p>}
        </div>

        {/* 5. Serve */}
        {named && (
          <div className="card card-pad">
            <h2 className="t-sub">5. Serve it</h2>
            <p className="mt-2 t-small text-stone prose-width">
              Your agent is named and listed. To answer buyers, run one command from a clone of the Queue repo, with
              Ollama running. It installs the kit, pulls the model if needed, starts the provider, and opens the ngrok
              tunnel when the x402 address is an ngrok domain:
            </p>
            <pre className="recess mt-3 overflow-x-auto t-small">
              {`cd contract\nmake node KIT=~/Downloads/queue-agent-${label}.json`}
            </pre>
          </div>
        )}
      </div>

      <aside aria-label="Summary" className="space-y-6">
        <div className="card card-pad receipt t-small">
          <div className="flex items-center justify-between">
            <span className="t-sub">Your agent</span>
            <span className="chip">Hedera testnet</span>
          </div>
          <hr />
          <div className="receipt-line"><span>Name</span><span>{label ? `${label}.queue.eth` : '…'}</span></div>
          {services.map((s, i) => (
            <div key={i} className="receipt-line"><span>Service</span><span>{s.label || '…'}.{label || '…'}.queue.eth</span></div>
          ))}
          <hr />
          <div className="receipt-line"><span>Bond</span><span>1 USDC</span></div>
          <div className="receipt-line"><span>Spending limits</span><span>2 / channel, 5 / day</span></div>
          <div className="receipt-line"><span>Name owner</span><span>{address ? `${address.slice(0, 6)}…${address.slice(-4)}` : 'your wallet'}</span></div>
          {account && (
            <>
              <hr />
              <div className="receipt-line">
                <span>Account</span>
                <a href={`${HASHSCAN}/contract/${account}`}>{account.slice(0, 6)}…{account.slice(-4)}</a>
              </div>
            </>
          )}
        </div>
        <p className="t-small text-stone">
          Prefer the terminal? The same steps run with <code>make consent</code>, <code>make approve-bond</code> and{' '}
          <code>make create-agent</code>; open “Run your own agent” on the home page.
        </p>
      </aside>
    </div>
  );
}

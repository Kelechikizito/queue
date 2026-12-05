'use client';

import { useEffect, useState } from 'react';

import type { Step } from '@/lib/demo/buyer';
import { dashedTx } from '@/lib/format';
import { HASHSCAN, topicLink } from '@/lib/queue/chain';
import * as wallet from '@/lib/wallet/hashpack';

const SAMPLES = [
  'How do payment channels make many small payments cheap?',
  'Why would an AI agent need a quantum-safe signature?',
  'What does an ENS name do that a plain web address cannot?',
];

/** The four checks, in order: what a buyer must see before trusting the next step. */
const CHECKS = [
  { key: 'lookup', label: 'Find bob in ENS: payee, price, the key that signs his receipts' },
  { key: 'offer', label: 'Ask without paying; his price must match ENS' },
  { key: 'paid', label: 'Pay 0.01 USDC on Hedera, and get the answer' },
  { key: 'receipt', label: 'Check the receipt was signed by the key in ENS' },
] as const;

const JSON_HEADERS = { 'content-type': 'application/json' };

/** A problem to show as is, rather than as a dropped connection. */
class WalletError extends Error {}

export function DemoClient() {
  const [question, setQuestion] = useState(SAMPLES[0]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [payFrom, setPayFrom] = useState<'house' | 'own'>('house');
  const [account, setAccount] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [signing, setSigning] = useState(false);
  const [walletMsg, setWalletMsg] = useState<string | null>(null);

  // A wallet connected on an earlier visit comes back without asking.
  useEffect(() => {
    if (payFrom !== 'own' || account) return;
    let current = true;
    wallet
      .restore()
      .then((a) => current && a && setAccount(a))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [payFrom, account]);

  const got = <K extends Step['step']>(k: K) => steps.find((s) => s.step === k) as Extract<Step, { step: K }> | undefined;
  const error = got('error');

  /** Reads one JSON step per line from a streaming response into the page. */
  async function readSteps(res: Response) {
    if (!res.ok || !res.body) {
      setRefused(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `The server answered ${res.status}.`);
      return;
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) if (l.trim()) setSteps((s) => [...s, JSON.parse(l) as Step]);
    }
  }

  async function ask() {
    setSteps([]);
    setRefused(null);
    setRunning(true);
    try {
      if (payFrom === 'house') {
        await readSteps(await fetch('/api/demo', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ question }) }));
      } else {
        await askFromWallet();
      }
    } catch (e) {
      setRefused(
        e instanceof WalletError
          ? e.message
          : 'The connection dropped before the answer came back. The payment may still have gone through: check the log below.',
      );
    } finally {
      setSigning(false);
      setRunning(false);
    }
  }

  /** Own wallet: the server quotes and builds the transfer, the wallet signs it, the server pays and checks. */
  async function askFromWallet() {
    if (!account) throw new WalletError('Connect your wallet first.');
    const res = await fetch('/api/demo/prepare', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ question, accountId: account }) });
    const prep = (await res.json()) as { steps?: Step[]; error?: string; required?: unknown; transaction?: string; body?: string };
    setSteps(prep.steps ?? []);
    if (!res.ok || !prep.transaction || !prep.body) {
      if (prep.steps?.length) setSteps((s) => [...s, { step: 'error', message: prep.error ?? 'Something went wrong.' }]);
      else setRefused(prep.error ?? `The server answered ${res.status}.`);
      return;
    }
    setSigning(true);
    let signatureMap: string;
    try {
      signatureMap = await wallet.signBody(account, prep.body);
    } catch (e) {
      setSteps((s) => [...s, { step: 'error', message: `Not paid: the wallet didn't sign (${e instanceof Error ? e.message : String(e)}).` }]);
      return;
    } finally {
      setSigning(false);
    }
    await readSteps(
      await fetch('/api/demo/pay', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ question, accountId: account, required: prep.required, transaction: prep.transaction, signatureMap }),
      }),
    );
  }

  async function connectWallet() {
    setWalletMsg(null);
    setConnecting(true);
    try {
      setAccount(await wallet.connect());
    } catch (e) {
      setWalletMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
  }

  async function disconnectWallet() {
    await wallet.disconnect();
    setAccount(null);
  }

  const lookup = got('lookup');
  const offer = got('offer');
  const paid = got('paid');
  const answer = got('answer');
  const receipt = got('receipt');
  const doneCount = CHECKS.filter((c) => got(c.key)).length;

  return (
    <div className="mt-14 grid gap-10 lg:grid-cols-[1fr_26rem]">
      <div className="card card-pad">
        <label htmlFor="q" className="t-sub block">
          Your question
        </label>
        <textarea id="q" className="field mt-2 min-h-28" maxLength={500} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <div className="mt-3 flex flex-wrap gap-2 t-small">
          {SAMPLES.map((s) => (
            <button key={s} type="button" className="rounded-pill bg-cream px-3 py-1 text-left hover:bg-sand" onClick={() => setQuestion(s)}>
              {s}
            </button>
          ))}
        </div>
        <fieldset className="mt-6">
          <legend className="t-small text-stone">Pay from</legend>
          <div className="mt-2 inline-flex rounded-pill bg-cream p-1 t-small font-medium">
            {(
              [
                ['house', 'Demo wallet (free for you)'],
                ['own', 'My Hedera wallet'],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className={`cursor-pointer rounded-pill px-4 py-2 ${payFrom === v ? 'bg-white' : ''}`}>
                <input type="radio" name="payFrom" value={v} className="sr-only" checked={payFrom === v} onChange={() => setPayFrom(v)} disabled={running} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        {payFrom === 'own' && (
          <div className="recess mt-4 t-small">
            {!wallet.PROJECT_ID ? (
              <p>Paying from your own wallet isn&apos;t set up on this site yet (WalletConnect needs a project id).</p>
            ) : account ? (
              <p className="flex flex-wrap items-center gap-3">
                <span>
                  Connected: <a href={`${HASHSCAN}/account/${account}`}>{account}</a>
                </span>
                <button type="button" className="underline" onClick={disconnectWallet} disabled={running}>
                  Disconnect
                </button>
              </p>
            ) : (
              <div>
                <p>
                  Use HashPack (or another Hedera wallet) on <strong>testnet</strong>, with testnet USDC linked and at least 0.01 USDC.
                  Your wallet signs one transfer to bob; Queue&apos;s facilitator pays the network fee.
                </p>
                <button type="button" className="btn mt-3" onClick={connectWallet} disabled={connecting}>
                  {connecting ? 'Waiting for your wallet…' : 'Connect wallet'}
                </button>
              </div>
            )}
            {walletMsg && <p className="mt-2">{walletMsg}</p>}
          </div>
        )}

        <button
          className="btn btn-action mt-6"
          onClick={ask}
          disabled={running || !question.trim() || (payFrom === 'own' && !account)}
        >
          {signing ? 'Approve the payment in your wallet…' : running ? 'Paying and waiting for bob…' : 'Pay 0.01 USDC and ask'}
        </button>
        {refused && <p className="recess mt-4 prose-width">{refused}</p>}

        <ol className="mt-10 space-y-4" aria-live="polite">
          {CHECKS.map((c, i) => {
            const ok = !!got(c.key);
            const failedHere = error && i === doneCount;
            const busy = running && !error && i === doneCount;
            return (
              <li key={c.key} className="flex gap-3">
                <span className="step-dot mt-0.5" data-state={ok ? 'done' : failedHere ? 'stopped' : 'waiting'} aria-hidden>
                  {ok ? '✓' : failedHere ? '✕' : i + 1}
                </span>
                <span className={ok ? '' : 'text-stone'}>
                  {c.label}
                  {busy && c.key === 'paid' && <span className="block t-small">bob&apos;s swarm is working: about a minute.</span>}
                  {failedHere && <span className="recess mt-2 block t-small text-ink">{error.message}</span>}
                </span>
              </li>
            );
          })}
        </ol>

        {answer && (
          <div className="mt-10 border-t border-mist pt-8">
            <h2 className="t-sub">bob&apos;s answer</h2>
            <p className="mt-3 prose-width whitespace-pre-wrap">{answer.output}</p>
          </div>
        )}
      </div>

      <aside aria-label="Receipt">
        {steps.length === 0 && !running ? (
          <div className="card card-pad t-small text-stone">The receipt prints here, one line for each check that passes.</div>
        ) : (
          <div className="card card-pad receipt">
            <div className="flex items-center justify-between">
              <span className="t-sub">Receipt</span>
              <span className="chip">Hedera testnet</span>
            </div>
            <hr />
            {lookup && (
              <div className="print-in">
                <div className="receipt-line"><span>Service</span><span>{lookup.name}</span></div>
                <div className="receipt-line"><span>Price (ENS)</span><span>{lookup.price}</span></div>
                <div className="receipt-line"><span>Signed by</span><span>{lookup.operator}</span></div>
                <div className="receipt-line"><span>Pays in</span><span>{lookup.prefersUsdc ? 'USDC (ENSIP-31)' : 'USDC'}</span></div>
              </div>
            )}
            {offer && (
              <div className="print-in">
                <hr />
                <div className="receipt-line"><span>Asked</span><span>{(Number(offer.amount) / 1e6).toFixed(2)} USDC</span></div>
                <div className="receipt-line"><span>To account</span><span>{offer.payTo}</span></div>
                <div className="receipt-line"><span>Matches ENS</span><span>yes</span></div>
              </div>
            )}
            {paid && (
              <div className="print-in">
                <hr />
                <div className="receipt-line"><span>Paid from</span><span>{paid.payer}</span></div>
                <div className="receipt-line">
                  <span>Payment</span>
                  <a href={`${HASHSCAN}/transaction/${dashedTx(paid.tx)}`}>on HashScan</a>
                </div>
                <div className="receipt-line"><span>Answered in</span><span>{paid.seconds} s</span></div>
              </div>
            )}
            {receipt && (
              <div className="print-in">
                <hr />
                <div className="receipt-line"><span>Receipt</span><span>{receipt.digest.slice(0, 10)}…{receipt.digest.slice(-6)}</span></div>
                <div className="receipt-line"><span>Signature</span><span>SLH-DSA, checked</span></div>
                {lookup?.hcsTopic && (
                  <div className="receipt-line">
                    <span>Public log</span>
                    <a href={topicLink(lookup.hcsTopic)}>HCS {lookup.hcsTopic}</a>
                  </div>
                )}
                <hr />
                <div className="flex items-center gap-3 font-medium"><span className="step-dot" data-state="done" aria-hidden>✓</span>Verified: paid, answered, signed</div>
              </div>
            )}
            {error && (
              <div className="print-in">
                <hr />
                <div className="flex items-center gap-3 font-medium"><span className="step-dot" data-state="stopped" aria-hidden>✕</span>Stopped</div>
                <div className="mt-1 text-stone">{error.message}</div>
              </div>
            )}
            {running && !error && <div className="mt-3 text-center text-stone">…</div>}
          </div>
        )}
      </aside>
    </div>
  );
}

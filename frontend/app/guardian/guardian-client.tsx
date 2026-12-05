'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { encodeAbiParameters, isAddress, keccak256, type Address, type Hex } from 'viem';

import type { AgentState, Held } from '@/lib/guardian';
import { enroll, forgetPasskey, parsePasskey, passkeyStore, signChallenge } from '@/lib/passkey/browser';
import { txLink } from '@/lib/queue/chain';

const ZERO = `0x${'00'.repeat(32)}` as Hex;
const usdcText = (units: string) => `${(Number(units) / 1e6).toLocaleString('en', { maximumFractionDigits: 6 })} USDC`;

type Action = 'approve' | 'reject' | 'freeze' | 'tighten';

async function readState(addr: string): Promise<{ state: AgentState | null; error?: string }> {
  try {
    const res = await fetch(`/api/guardian?account=${addr}`);
    const j = await res.json();
    if (!res.ok) throw new Error(j.error);
    return { state: j as AgentState };
  } catch (e) {
    return { state: null, error: `Couldn't read that account: ${e instanceof Error ? e.message : e}` };
  }
}

export function GuardianClient({ defaultAccount }: { defaultAccount: Address }) {
  const rawPasskey = useSyncExternalStore(passkeyStore.subscribe, passkeyStore.snapshot, passkeyStore.serverSnapshot);
  const passkey = useMemo(() => parsePasskey(rawPasskey), [rawPasskey]);
  const [account, setAccount] = useState<string>(defaultAccount);
  const [state, setState] = useState<AgentState | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load(addr: string) {
    if (!isAddress(addr)) return;
    setLoading(true);
    setMessage(null);
    const result = await readState(addr);
    setState(result.state);
    if (result.error) setMessage({ ok: false, text: result.error });
    setLoading(false);
  }

  // The default account, once, on arrival.
  useEffect(() => {
    let current = true;
    void readState(defaultAccount).then((result) => {
      if (!current) return;
      setState(result.state);
      if (result.error) setMessage({ ok: false, text: result.error });
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [defaultAccount]);

  async function signUp() {
    setMessage(null);
    try {
      await enroll('Queue guardian');
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Ask the account for its challenge, sign it with the passkey, and have the relay send it. */
  async function act(action: Action, subject: Hex, extra: Record<string, unknown>, label: string) {
    if (!passkey || !state?.ready) return;
    setBusy(label);
    setMessage(null);
    try {
      const c = await fetch(`/api/guardian?account=${state.account}&op=${action}&subject=${subject}`);
      const { challenge, error } = await c.json();
      if (!c.ok) throw new Error(error);
      const auth = await signChallenge(passkey, challenge);
      const res = await fetch('/api/guardian', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          account: state.account,
          action,
          ...extra,
          auth: { ...auth, challengeIndex: auth.challengeIndex.toString(), typeIndex: auth.typeIndex.toString() },
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setMessage({ ok: j.status === 'success', text: j.status === 'success' ? `${label}: done.` : `${label}: the transaction reverted.`, tx: j.hash });
      await load(state.account);
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  const heldSubject = (h: Held) => keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes32' }], [BigInt(h.id), h.callHash]));
  const mine = state?.ready && state.guardian && passkey && state.guardian.x === passkey.x && state.guardian.y === passkey.y;

  return (
    <section className="mt-16 grid gap-6 lg:grid-cols-[24rem_1fr]">
      <div className="card card-pad">
        <h2 className="t-title">Your passkey</h2>
        {passkey ? (
          <>
            <p className="mt-2 t-small text-stone">
              Made on this device {new Date(passkey.createdAt).toLocaleDateString()}. Its public key is the
              account&apos;s guardian: give it to the operator when the agent is created.
            </p>
            <dl className="mt-3 t-small break-all">
              <dt className="text-stone">x</dt>
              <dd>{passkey.x}</dd>
              <dt className="mt-2 text-stone">y</dt>
              <dd>{passkey.y}</dd>
            </dl>
            <div className="mt-3 flex gap-3">
              <button className="btn btn-plain" onClick={() => navigator.clipboard.writeText(`${passkey.x},${passkey.y}`)}>
                Copy public key
              </button>
              <button className="t-small text-stone underline" onClick={forgetPasskey}>
                Forget on this device
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-2 t-small text-stone">
              Your phone or laptop makes the key and keeps it. You unlock it with your fingerprint, face or PIN. It
              never leaves the device.
            </p>
            <button className="btn btn-grass mt-5" onClick={signUp}>
              Create a passkey
            </button>
          </>
        )}
      </div>

      <div className="card card-pad">
        <h2 className="t-title">The agent&apos;s account</h2>
        <form
          className="mt-3 flex flex-wrap gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void load(account);
          }}
        >
          <input className="field flex-1 min-w-72" value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account address" />
          <button className="btn btn-plain" disabled={loading || !isAddress(account)}>
            {loading ? 'Reading…' : 'Show'}
          </button>
        </form>

        {message && (
          <p className={`mt-4 ${message.ok ? '' : 'recess'}`}>
            {message.text} {message.tx && <a href={txLink(message.tx)}>See it on HashScan</a>}
          </p>
        )}

        {state && !state.ready && (
          <p className="mt-6 prose-width">
            This account was made before passkeys existed in Queue. Approvals, freezing and limits arrive with the
            redeploy of the agent contracts. Until then you can make your passkey here, ready to name as the
            guardian of a new account.
          </p>
        )}

        {state?.ready && (
          <div className="mt-6">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <dt className="t-small text-stone">Status</dt>
                <dd className="flex items-center gap-2 font-medium">
                  <span className={`h-3 w-3 rounded-full ${state.frozen ? 'bg-ink' : 'bg-grass'}`} aria-hidden />
                  {state.frozen ? 'Frozen' : 'Running'}
                </dd>
              </div>
              <div>
                <dt className="t-small text-stone">Left to spend today</dt>
                <dd>{usdcText(state.remainingToday)}</dd>
              </div>
              <div>
                <dt className="t-small text-stone">Daily limit</dt>
                <dd>{usdcText(state.policy.dailyLimit)}</dd>
              </div>
              <div>
                <dt className="t-small text-stone">Largest channel</dt>
                <dd>{usdcText(state.policy.maxChannel)}</dd>
              </div>
            </dl>

            {!state.guardian && <p className="mt-6 text-stone">This account has no passkey guardian: held calls can only expire.</p>}
            {state.guardian && !mine && (
              <p className="mt-6 text-stone">
                {passkey ? 'Your passkey is not this account\'s guardian.' : 'Create or bring the guardian\'s passkey to act on this account.'}
              </p>
            )}

            <h3 className="mt-10 font-medium">Waiting for you ({state.held.length})</h3>
            {state.held.length === 0 ? (
              <p className="mt-2 t-small text-stone">Nothing is held. The agent is staying inside its limits.</p>
            ) : (
              <ul className="mt-3 divide-y divide-mist border-y border-mist">
                {state.held.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center gap-4 py-4">
                    <div className="flex-1 min-w-60">
                      <div className="font-medium">The agent wants to {h.what}</div>
                      <div className="t-small text-stone">
                        Held because {h.reason}. Expires {new Date(h.expiresAt * 1000).toLocaleString()}.
                      </div>
                    </div>
                    <button
                      className="btn btn-grass"
                      disabled={!mine || !!busy}
                      onClick={() => act('approve', heldSubject(h), { id: h.id, target: h.target, value: h.value, data: h.data }, 'Approve')}
                    >
                      {busy === 'Approve' ? 'Approving…' : 'Approve'}
                    </button>
                    <button className="btn btn-plain" disabled={!mine || !!busy} onClick={() => act('reject', heldSubject(h), { id: h.id }, 'Reject')}>
                      {busy === 'Reject' ? 'Rejecting…' : 'Reject'}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-10 flex flex-wrap items-start gap-10">
              <div className="max-w-xs">
                <h3 className="font-medium">Freeze the agent</h3>
                <p className="mt-1 t-small text-stone">Every call it signs is held until you approve it. Unfreezing needs your passkey and the agent&apos;s key.</p>
                <button className="btn btn-coral mt-3" disabled={!mine || state.frozen || !!busy} onClick={() => act('freeze', ZERO, {}, 'Freeze')}>
                  {busy === 'Freeze' ? 'Freezing…' : state.frozen ? 'Frozen' : 'Freeze now'}
                </button>
              </div>
              <Tighten policy={state.policy} disabled={!mine || !!busy} onTighten={(p) => {
                const subject = keccak256(encodeAbiParameters([{ type: 'uint64' }, { type: 'uint64' }, { type: 'uint64' }], [BigInt(p.maxChannel), BigInt(p.dailyLimit), BigInt(p.maxApproval)]));
                return act('tighten', subject, { policy: p }, 'Lower the limits');
              }} />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

type Policy = { maxChannel: string; dailyLimit: string; maxApproval: string };

/** Lower the limits: the passkey alone may make them stricter, never looser. */
function Tighten({ policy, disabled, onTighten }: { policy: Policy; disabled: boolean; onTighten: (p: Policy) => Promise<void> }) {
  const [daily, setDaily] = useState(Number(policy.dailyLimit) / 1e6);
  const [channel, setChannel] = useState(Number(policy.maxChannel) / 1e6);
  const units = (v: number) => BigInt(Math.round(v * 1e6)).toString();
  const looser = BigInt(units(daily)) > BigInt(policy.dailyLimit) || BigInt(units(channel)) > BigInt(policy.maxChannel);
  return (
    <div className="max-w-sm">
      <h3 className="font-medium">Lower the limits</h3>
      <p className="mt-1 t-small text-stone">Your passkey can make them stricter on its own. Raising them needs the agent&apos;s key too.</p>
      <div className="mt-3 grid grid-cols-2 gap-3 t-small">
        <label>
          Daily limit (USDC)
          <input className="field mt-1" type="number" min={0} step="0.01" value={daily} onChange={(e) => setDaily(Number(e.target.value))} />
        </label>
        <label>
          Largest channel (USDC)
          <input className="field mt-1" type="number" min={0} step="0.01" value={channel} onChange={(e) => setChannel(Number(e.target.value))} />
        </label>
      </div>
      {looser && <p className="recess mt-2 t-small">That raises a limit. The passkey alone can only lower them.</p>}
      <button
        className="btn btn-plain mt-3"
        disabled={disabled || looser}
        onClick={() => onTighten({ maxChannel: units(channel), dailyLimit: units(daily), maxApproval: policy.maxApproval })}
      >
        Lower the limits
      </button>
    </div>
  );
}

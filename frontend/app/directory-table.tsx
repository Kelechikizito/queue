'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import type { Operator, Service } from '@/lib/directory';
import type { Earned } from '@/lib/earnings';
import { dashedTx } from '@/lib/format';
import { HASHSCAN, topicLink } from '@/lib/queue/chain';

type Sort = 'name' | 'price';

const ens = (name: string) => `https://sepolia.app.ens.domains/${name}`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
/** USDC units as text: at least two decimals, up to four, without trailing zeros past two. */
const usdcText = (units: number) => (units / 1e6).toFixed(4).replace(/(\.\d\d\d?)0+$/, '$1').replace(/(\.\d\d)0$/, '$1');
const byPrice = (a: Service, b: Service) => (a.priceUnits ?? Infinity) - (b.priceUnits ?? Infinity);

export function DirectoryTable({ operators }: { operators: Operator[] }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('price');
  const [showGone, setShowGone] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [earned, setEarned] = useState<Record<string, Earned>>({});

  // What each agent has earned, read fresh from Hedera (the directory itself is cached for a few minutes).
  const loadEarned = useCallback((account: string) => {
    fetch(`/api/earned?account=${account}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Earned>) : null))
      .then((e) => e && setEarned((all) => ({ ...all, [account.toLowerCase()]: e })))
      .catch(() => {});
  }, []);
  useEffect(() => {
    for (const op of operators) if (op.account) loadEarned(op.account);
  }, [operators, loadEarned]);

  const q = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const hit = (...vs: (string | null)[]) => !q || vs.some((v) => v?.toLowerCase().includes(q));
    return operators
      .map((op) => {
        const visible = op.services.filter((s) => showGone || s.live);
        // A search that matches the parent shows all its services; otherwise only the services that match.
        const services = hit(op.name, op.description) ? visible : visible.filter((s) => hit(s.name, s.model, s.context, s.price));
        services.sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : byPrice(a, b)));
        return { ...op, services, cheapest: [...services].sort(byPrice)[0] };
      })
      .filter((op) => op.services.length > 0)
      .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : byPrice(a.cheapest, b.cheapest)));
  }, [operators, q, sort, showGone]);

  const gone = operators.flatMap((o) => o.services).filter((s) => !s.live).length;
  // While searching, every matching parent opens, so the matches are visible.
  const isOpen = (name: string) => !!q || open.has(name);
  const toggle = (name: string, account: string | null) => {
    if (account && !open.has(name)) loadEarned(account); // opening a card shows its latest sales
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  return (
    <div>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex-1 min-w-64">
          <span className="t-small text-stone">Search agents, services or models</span>
          <input className="field mt-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="alice, llama, research…" />
        </label>
        <label>
          <span className="t-small text-stone">Sort by</span>
          <select className="field mt-1" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="price">Price, lowest first</option>
            <option value="name">Name</option>
          </select>
        </label>
        {gone > 0 && (
          <label className="flex items-center gap-2 t-small pb-3">
            <input type="checkbox" className="accent-ink" checked={showGone} onChange={(e) => setShowGone(e.target.checked)} />
            Show delisted ({gone})
          </label>
        )}
      </div>

      <ul className="mt-6 flex flex-col gap-3">
        {groups.map((op) => {
          const expanded = isOpen(op.name);
          const n = op.services.length;
          const e = op.account ? earned[op.account.toLowerCase()] : undefined;
          return (
            <li key={op.name} className="card agent">
              <button
                type="button"
                className="agent-head"
                aria-expanded={expanded}
                aria-controls={`svc-${op.name}`}
                onClick={() => toggle(op.name, op.account)}
              >
                <span className={`agent-chevron ${expanded ? 'is-open' : ''}`} aria-hidden>
                  ›
                </span>
                <span className="min-w-0">
                  <span className="t-sub block">{op.name}</span>
                  {op.description && <span className="t-small text-stone block prose-width mt-1">{op.description}</span>}
                </span>
                <span className="agent-meta t-small">
                  <span className="chip">
                    {n} service{n === 1 ? '' : 's'}
                  </span>
                  {op.cheapest?.price && <span className="text-stone whitespace-nowrap">from {op.cheapest.price}</span>}
                  {e && <span className="whitespace-nowrap">earned {usdcText(e.units)} USDC</span>}
                </span>
              </button>

              {expanded && (
                <div id={`svc-${op.name}`} className="mt-5">
                  <p className="t-small text-stone flex flex-wrap gap-x-5 gap-y-1">
                    <a href={ens(op.name)}>{op.name} on ENS</a>
                    {op.account && (
                      <span>
                        Paid to{' '}
                        <a href={`${HASHSCAN}/account/${op.account}`}>{short(op.account)}</a>
                      </span>
                    )}
                    {e && (
                      <span className="text-ink">
                        Earned {usdcText(e.units)} USDC from {e.sales} sale{e.sales === 1 ? '' : 's'}
                        {e.lastTx && (
                          <>
                            {' · '}
                            <a href={`${HASHSCAN}/transaction/${dashedTx(e.lastTx)}`}>latest</a>
                          </>
                        )}
                      </span>
                    )}
                    {op.linked && <span className="text-ink">✓ Wallet confirms this name (ENSIP-28)</span>}
                    {op.linked === false && <span className="text-ink">⚠ Wallet hasn&apos;t confirmed this name</span>}
                  </p>
                  <div className="overflow-x-auto mt-3">
                    <table className="listing">
                      <thead>
                        <tr>
                          <th>Service</th>
                          <th>Model</th>
                          <th>Price</th>
                          <th>Receipts</th>
                        </tr>
                      </thead>
                      <tbody>
                        {op.services.map((s) => (
                          <tr key={s.tokenId} className={s.live ? '' : 'opacity-50'}>
                            <td>
                              <a href={ens(s.name)} className="font-medium">
                                {s.name.slice(0, s.name.indexOf('.'))}
                              </a>
                              <span className="text-stone">.{op.name}</span>
                              {s.context && <div className="t-small text-stone prose-width mt-1">{s.context}</div>}
                              {s.account && op.account && s.account.toLowerCase() !== op.account.toLowerCase() && (
                                <div className="t-small mt-1">
                                  Pays <a href={`${HASHSCAN}/account/${s.account}`}>{short(s.account)}</a>
                                </div>
                              )}
                              {!s.live && <span className="chip mt-1">Delisted</span>}
                            </td>
                            <td className="t-small">{s.model ?? 'not set'}</td>
                            <td className="whitespace-nowrap">
                              {s.price ?? 'not set'}
                              {s.prefersUsdc && <div className="t-small text-stone">USDC on Hedera</div>}
                            </td>
                            <td className="t-small whitespace-nowrap">
                              {s.hcsTopic ? <a href={topicLink(s.hcsTopic)}>Log {s.hcsTopic}</a> : 'no public log'}
                              {s.pqKey && <div className="text-stone">SLH-DSA signed</div>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </li>
          );
        })}
        {groups.length === 0 && (
          <li className="card t-small text-stone">
            Nothing matches &ldquo;{query}&rdquo;. Try alice or llama.
          </li>
        )}
      </ul>
    </div>
  );
}

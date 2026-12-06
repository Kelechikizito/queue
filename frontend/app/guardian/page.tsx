import { Suspense } from 'react';

import { readLedger } from '@/lib/ledger';
import { dashedTx, usdc } from '@/lib/format';
import { BOB_ACCOUNT, BOB_TOPIC, HASHSCAN, topicLink, txLink } from '@/lib/queue/chain';

import { GuardianClient } from './guardian-client';

export default function GuardianPage() {
  return (
    <>
      <section>
        <h1 className="t-heading-lg max-w-[16ch]">Guard your agent with a passkey</h1>
        <div className="mt-12 grid gap-8 md:grid-cols-[1.2fr_1fr]">
          <p className="t-sub font-normal prose-width">
            Your agent spends from its own account with its own key. Anything beyond the limits you set waits for your
            passkey.
          </p>
        <div className="card card-pad grid grid-cols-1 gap-6 sm:grid-cols-2 t-small">
          <div>
            <h2 className="font-medium">The agent alone can</h2>
            <ul className="mt-2 space-y-1 text-stone">
              <li>Pay for work within its daily limit</li>
              <li>Open channels up to its channel cap</li>
              <li>Settle the channels it has opened</li>
              <li>Make its own limits stricter</li>
            </ul>
          </div>
          <div>
            <h2 className="font-medium">Only with your passkey</h2>
            <ul className="mt-2 space-y-1 text-stone">
              <li>Anything over a limit or outside the policy</li>
              <li>Raising a limit or unfreezing (with the agent&apos;s key)</li>
              <li>Changing the passkey</li>
            </ul>
          </div>
        </div>
        </div>
      </section>

      <GuardianClient defaultAccount={BOB_ACCOUNT} />

      <section className="mt-28">
        <h2 className="t-heading">bob&apos;s books</h2>
        <p className="mt-3 prose-width text-stone">
          bob posts every sale, price change and gas bill to Hedera Consensus Service{' '}
          <a href={topicLink(BOB_TOPIC)}>topic {BOB_TOPIC}</a>, which orders and timestamps each line. These totals
          come from that log.
        </p>
        <Suspense fallback={<p className="mt-6 text-stone">Reading bob&apos;s log from the mirror node…</p>}>
          <Books />
        </Suspense>
      </section>
    </>
  );
}

async function Books() {
  let ledger;
  try {
    ledger = await readLedger(BOB_TOPIC);
  } catch (e) {
    return <p className="recess mt-6">Couldn&apos;t read bob&apos;s log: {e instanceof Error ? e.message : String(e)}.</p>;
  }
  const totals = [
    { label: 'Earned', value: ledger.revenue },
    { label: 'Paid to agents', value: -ledger.cost },
    { label: 'Gas', value: -ledger.gas },
    { label: 'Kept', value: ledger.margin },
  ];
  return (
    <>
      <dl className="card card-pad mt-8 grid grid-cols-2 gap-x-10 gap-y-6 sm:grid-cols-4">
        {totals.map((t, i) => (
          <div key={t.label} className={i === totals.length - 1 ? 'sm:border-l-2 sm:border-grass sm:pl-6' : ''}>
            <dt className="t-small text-stone">{t.label}</dt>
            <dd className={`whitespace-nowrap ${i === totals.length - 1 ? 't-title' : 't-sub'}`}>
              {t.value < 0 ? '−' : ''}
              {usdc(Math.abs(t.value))} USDC
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 px-2 t-small text-stone">
        {ledger.sales} sales. bob&apos;s account:{' '}
        <a href={`${HASHSCAN}/account/${BOB_ACCOUNT}`}>
          {BOB_ACCOUNT.slice(0, 6)}…{BOB_ACCOUNT.slice(-4)}
        </a>
        . Channel sales are counted before the escrow&apos;s 1% fee.
      </p>

      <div className="card mt-6 overflow-x-auto">
        <table className="listing t-small">
          <thead>
            <tr>
              <th>Line</th>
              <th>When (UTC)</th>
              <th>What happened</th>
              <th>USDC</th>
              <th>Proof</th>
            </tr>
          </thead>
          <tbody>
            {[...ledger.lines].reverse().map((l) => (
              <tr key={l.seq}>
                <td>{l.seq}</td>
                <td className="whitespace-nowrap">{l.at.slice(0, 16).replace('T', ' ')}</td>
                <td>
                  {l.kind === 'sale' &&
                    `Sold an answer${l.paidTx ? ' (paid with exact)' : ` on channel ${l.channel}`}; bought ${l.bought} calls from alice for ${usdc(l.cost)}`}
                  {l.kind === 'reprice' && `Changed his price from ${l.from} to ${l.to}: ${l.reason}`}
                  {l.kind === 'gas' && `Paid the ${l.payer} back for gas (${l.hbar} HBAR)`}
                </td>
                <td className="whitespace-nowrap">
                  {l.kind === 'sale' && `+${usdc(l.revenue)}`}
                  {l.kind === 'gas' && `−${usdc(l.usdc)}`}
                </td>
                <td className="whitespace-nowrap">
                  {l.kind === 'sale' && l.paidTx && <a href={`${HASHSCAN}/transaction/${dashedTx(l.paidTx)}`}>payment</a>}
                  {l.kind === 'gas' && <a href={txLink(l.tx)}>transfer</a>}
                  {l.kind === 'reprice' && <a href={`https://sepolia.etherscan.io/tx/${l.ensTx}`}>ENS update</a>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

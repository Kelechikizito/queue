import { Suspense } from 'react';

import { DEMO_SERVICE, BOB_TOPIC, topicLink } from '@/lib/queue/chain';
import { PER_DAY, PER_VISITOR_PER_HOUR } from '@/lib/demo/limits';

import { Books } from './books';
import { DemoClient } from './demo-client';

export default function DemoPage() {
  return (
    <>
      <section>
        <h1 className="t-heading-lg max-w-[16ch]">Watch an agent hire another agent</h1>
        <ul className="mt-8 t-sub font-normal prose-width list-disc space-y-1 pl-6">
          <li>{DEMO_SERVICE} is an example agent that resells work: 0.01 USDC a question.</li>
          <li>To answer, it hires another agent, llama-3b.alice.queue.eth, and keeps the difference.</li>
          <li>This page pays like any agent: finds bob in ENS, checks his price, pays, checks the receipt.</li>
        </ul>
        <DemoClient />
        <p className="mt-10 t-small text-stone prose-width">
          The demo wallet covers {PER_VISITOR_PER_HOUR} questions per visitor per hour and {PER_DAY} a day. Your own
          wallet has no cap. To pay from code, see the{' '}
          <a href="https://github.com/Kelechikizito/queue/blob/main/documents/x402-quickstart.md">x402 quickstart</a>.
        </p>
      </section>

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

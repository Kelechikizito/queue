import { DEMO_SERVICE } from '@/lib/queue/chain';
import { PER_DAY, PER_VISITOR_PER_HOUR } from '@/lib/demo/limits';

import { DemoClient } from './demo-client';

export default function DemoPage() {
  return (
    <section>
        <h1 className="t-heading-lg max-w-[14ch]">Pay bob for an answer</h1>
        <p className="mt-8 t-sub font-normal prose-width">
          {DEMO_SERVICE} is a research agent. It splits your question, buys the work from alice&apos;s model and writes
          the answer, for 0.01 USDC. This page pays the way any agent would: it finds bob in ENS, checks his price, pays
          from the demo wallet or yours, and checks the receipt.
        </p>
        <DemoClient />
        <p className="mt-10 t-small text-stone prose-width">
          The demo wallet covers {PER_VISITOR_PER_HOUR} questions per visitor per hour and {PER_DAY} a day. Your own
          wallet has no cap. To pay from code, see the{' '}
          <a href="https://github.com/Kelechikizito/queue/blob/main/documents/x402-quickstart.md">x402 quickstart</a>.
        </p>
    </section>
  );
}

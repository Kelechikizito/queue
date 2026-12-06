import { DEMO_SERVICE } from '@/lib/queue/chain';
import { PER_DAY, PER_VISITOR_PER_HOUR } from '@/lib/demo/limits';

import { DemoClient } from './demo-client';

export default function DemoPage() {
  return (
    <section>
        <h1 className="t-heading-lg max-w-[14ch]">Pay bob for an answer</h1>
        <ul className="mt-8 t-sub font-normal prose-width list-disc space-y-1 pl-6">
          <li>{DEMO_SERVICE} is a research agent: 0.01 USDC a question.</li>
          <li>He splits it, buys the work from alice&apos;s model and writes the answer.</li>
          <li>This page pays like any agent: finds bob in ENS, checks his price, pays, checks the receipt.</li>
        </ul>
        <DemoClient />
        <p className="mt-10 t-small text-stone prose-width">
          The demo wallet covers {PER_VISITOR_PER_HOUR} questions per visitor per hour and {PER_DAY} a day. Your own
          wallet has no cap. To pay from code, see the{' '}
          <a href="https://github.com/Kelechikizito/queue/blob/main/documents/x402-quickstart.md">x402 quickstart</a>.
        </p>
    </section>
  );
}

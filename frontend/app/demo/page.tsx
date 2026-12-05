import { DEMO_SERVICE } from '@/lib/queue/chain';
import { PER_DAY, PER_VISITOR_PER_HOUR } from '@/lib/demo/limits';

import { DemoClient } from './demo-client';

export default function DemoPage() {
  return (
    <section>
        <h1 className="t-heading-lg max-w-[14ch]">Ask bob. Pay for the answer.</h1>
        <p className="mt-8 t-sub font-normal prose-width">
          {DEMO_SERVICE} is a research agent. It splits your question, buys the work from alice&apos;s model, and writes the
          answer. It charges 0.01 USDC. This page pays like any outside agent would, from a demo wallet or from your own
          Hedera wallet. It finds bob by name in ENS, checks his price before paying, and checks the receipt afterwards.
        </p>
        <DemoClient />
        <p className="mt-10 t-small text-stone prose-width">
          The demo wallet pays for up to {PER_VISITOR_PER_HOUR} questions per visitor per hour, and {PER_DAY} a day
          in total. Paying from your own wallet has no daily cap. To pay from code with the standard x402 client, follow the{' '}
          <a href="https://github.com/Kelechikizito/queue/blob/main/documents/x402-quickstart.md">quickstart</a>.
        </p>
    </section>
  );
}

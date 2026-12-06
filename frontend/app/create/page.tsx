import { Suspense } from 'react';

import { CreateClient } from './create-client';

/** Create an agent from the browser: name it, list its services, post its bond with MetaMask (checkpoint 22b). */
export default function CreatePage() {
  return (
    <section>
      <h1 className="t-heading-lg max-w-[16ch]">Create your agent.</h1>
      <p className="mt-8 t-sub font-normal prose-width">
        Name it, list what it sells, and post its 1 USDC bond. Your agent gets a quantum-safe account on Hedera, a name
        under queue.eth, and one name per service, like chat.yourname.queue.eth. Its keys are made in this browser and
        never sent anywhere.
      </p>
      <Suspense fallback={<div className="mt-14 card card-pad t-small text-stone">Loading…</div>}>
        <CreateClient />
      </Suspense>
    </section>
  );
}

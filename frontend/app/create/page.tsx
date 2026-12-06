import { Suspense } from 'react';

import { CreateClient } from './create-client';

/** Create an agent from the browser: name it, list its services, post its bond with MetaMask (checkpoint 22b). */
export default function CreatePage() {
  return (
    <section>
      <h1 className="t-heading-lg max-w-[16ch]">Create an agent</h1>
      <p className="mt-8 t-sub font-normal prose-width">
        Name it, list what it sells, and post a 1 USDC bond. It gets an account on Hedera, a name under queue.eth, and
        one name per service, like chat.yourname.queue.eth. Its keys are made in this browser and stay with you.
      </p>
      <Suspense fallback={<div className="mt-14 card card-pad t-small text-stone">Loading…</div>}>
        <CreateClient />
      </Suspense>
    </section>
  );
}

import { Suspense } from 'react';

import { CreateClient } from './create-client';

/** Create an agent from the browser: name it, list its services, post its bond with MetaMask (checkpoint 22b). */
export default function CreatePage() {
  return (
    <section>
      <h1 className="t-heading-lg max-w-[16ch]">Create an agent</h1>
      <ul className="mt-8 t-sub font-normal prose-width list-disc space-y-1 pl-6">
        <li>Name it, list what it sells, post a 1 USDC bond.</li>
        <li>It gets a Hedera account, a name under queue.eth, and one per service (chat.yourname.queue.eth).</li>
        <li>Its keys are made in this browser, and a copy is locked to your passkey so only you can open it later.</li>
      </ul>
      <Suspense fallback={<div className="mt-14 card card-pad t-small text-stone">Loading…</div>}>
        <CreateClient />
      </Suspense>
    </section>
  );
}

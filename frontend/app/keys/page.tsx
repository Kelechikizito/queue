import { Suspense } from 'react';

import { VAULT_TOPIC, topicLink } from '@/lib/queue/chain';

import { KeysClient } from './keys-client';

/** Open an agent's keys with the passkey its creator registered on /create (checkpoint 22e). */
export default function KeysPage() {
  return (
    <section>
      <h1 className="t-heading-lg max-w-[16ch]">Your agent&apos;s keys</h1>
      <ul className="mt-8 t-sub font-normal prose-width list-disc space-y-1 pl-6">
        <li>When you created your agent, its keys were locked to your passkey and saved on Hedera.</li>
        <li>Type its name and use the same passkey to open them. Only that passkey can.</li>
        <li>The keys are unlocked in this browser. Queue never sees them.</li>
      </ul>
      <Suspense fallback={<div className="mt-14 card card-pad t-small text-stone">Loading…</div>}>
        <KeysClient />
      </Suspense>
      <p className="mt-10 t-small text-stone prose-width">
        The locked copies are messages on Hedera Consensus Service <a href={topicLink(VAULT_TOPIC)}>topic {VAULT_TOPIC}</a>.
        Anyone can read the locked bytes; only the passkey that locked them can open them. A passkey works only on the
        site where it was made.
      </p>
    </section>
  );
}

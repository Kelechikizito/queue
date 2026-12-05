// The spot-checker's judgement, kept pure so it can be tested: given an answer a buyer got (the exact request, the
// output, the signed receipt) and what a trusted node produced re-running that request, did the provider lie?
//
// It accuses only when it can be sure:
//   - the request is deterministic (temperature 0, a fixed seed), so the same model must give the same text;
//   - the trusted node has the very model the receipt names (same Ollama digest);
//   - the trusted node gives the same text twice in a row, so a difference isn't its own noise;
//   - the receipt really covers this request.
// Then a receipt whose output differs from the re-run is a lie: the provider answered with something other than
// the model it signed for (a cheaper model, a cached or made-up answer).

import type { Hex } from 'viem';

import type { OllamaRequest } from '../provider/ollama.ts';
import { textHash, type Receipt } from '../provider/receipt.ts';

/** What the spot-checker keeps of each answer a buyer got. */
export type Evidence = {
  service: string;
  /** The service's account (its ENS payee): whose bond is at stake. */
  account: Hex;
  request: OllamaRequest;
  output: string;
  receipt: Receipt;
  digest: Hex;
  /** The provider's SLH-DSA receipt signature, base64. */
  signature: string;
};

export type Verdict =
  | { kind: 'honest' }
  | { kind: 'lie'; claimed: Hex; checked: Hex }
  | { kind: 'uncheckable'; reason: string };

/** Whether the request can be re-run to the same text at all. Returns a reason if not. */
export function uncheckable(e: Evidence, trustedModelHash: Hex | undefined): string | undefined {
  const o = e.request.options;
  if (o?.temperature !== 0 || typeof o.seed !== 'number') return 'not deterministic (temperature 0 and a seed needed)';
  if (textHash(JSON.stringify(e.request)) !== e.receipt.requestHash) return 'the receipt is for another request';
  if (!trustedModelHash) return `the trusted node doesn't have ${e.request.model}`;
  if (trustedModelHash.toLowerCase() !== e.receipt.modelHash.toLowerCase()) {
    return `the trusted node's ${e.request.model} is another build than the receipt names`;
  }
  return undefined;
}

/** The verdict from two re-runs of the request on the trusted node. */
export function verdict(e: Evidence, trustedModelHash: Hex | undefined, reruns: [string, string]): Verdict {
  const reason = uncheckable(e, trustedModelHash);
  if (reason) return { kind: 'uncheckable', reason };
  if (reruns[0] !== reruns[1]) return { kind: 'uncheckable', reason: 'the trusted node is not deterministic itself' };
  const checked = textHash(reruns[0]);
  return checked === e.receipt.outputHash ? { kind: 'honest' } : { kind: 'lie', claimed: e.receipt.outputHash, checked };
}

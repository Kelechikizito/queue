// The gas meter: every Hedera transaction Queue's infrastructure pays for on an agent's behalf, and what it cost.
//   - the relayer: the PQ signature checks (in steps) and the `execute` behind every AgentAccount call
//   - the facilitator: the fee for each `exact` payment it settles to a service
// An agent that pays its own way owes these back. The collector (gas.ts) turns them into USDC and takes them from
// the agent's allowance. One JSON line per transaction in agents/.keys/gas-meter.jsonl: several processes (the
// provider, the swarm, the facilitator) append to it, and appending a short line never interleaves.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Address, Hash } from 'viem';

export type Payer = 'relayer' | 'facilitator';

export type GasLine = {
  at: string;
  /** The agent the transaction was for: its AgentAccount (EVM address, lowercase). */
  account: Address;
  payer: Payer;
  what: string;
  /** The transaction: an EVM hash for the relayer, a Hedera transaction id for the facilitator. */
  tx: string;
  /** What it cost, in tinybars (1 HBAR = 1e8). */
  tinybar: string;
};

const DIR = new URL('../../.keys/', import.meta.url);
export const METER_FILE = fileURLToPath(new URL('gas-meter.jsonl', DIR));

/** 1 tinybar = 1e10 weibar: Hedera's JSON-RPC prices gas in weibars, 18 decimals, like wei. */
const WEIBAR_PER_TINYBAR = 10_000_000_000n;

/**
 * What an EVM transaction cost on Hedera, in tinybars. Hedera charges for at least 80% of the gas limit, however
 * little was used (so a generous limit is paid for), at the effective gas price.
 */
export function chargedTinybar(gasUsed: bigint, gasLimit: bigint, effectiveGasPrice: bigint): bigint {
  const floor = (gasLimit * 4n + 4n) / 5n;
  const gas = gasUsed > floor ? gasUsed : floor;
  return (gas * effectiveGasPrice + WEIBAR_PER_TINYBAR - 1n) / WEIBAR_PER_TINYBAR;
}

/** Appends one line. Never throws: a metering hiccup must not fail the payment or the call it measured. */
export function meter(line: Omit<GasLine, 'at'>, file = METER_FILE): void {
  try {
    mkdirSync(fileURLToPath(DIR), { recursive: true, mode: 0o700 });
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...line, account: line.account.toLowerCase() }) + '\n', { mode: 0o600 });
  } catch (err) {
    console.warn(`gas meter: could not record ${line.tx}: ${(err as Error).message}`);
  }
}

/** Meters an EVM transaction the relayer sent for `account`, from its receipt and the gas limit it was sent with. */
export function meterReceipt(
  account: Address,
  what: string,
  hash: Hash,
  receipt: { gasUsed: bigint; effectiveGasPrice: bigint },
  gasLimit: bigint,
  file = METER_FILE,
): void {
  meter({ account, payer: 'relayer', what, tx: hash, tinybar: chargedTinybar(receipt.gasUsed, gasLimit, receipt.effectiveGasPrice).toString() }, file);
}

export function readMeter(file = METER_FILE): GasLine[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as GasLine];
      } catch {
        return []; // a half-written last line from a crash
      }
    });
}

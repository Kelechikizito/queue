// Small formatting helpers shared by server and browser code.

/** Hedera's `0.0.x@sec.nanos` transaction id in the dashed form HashScan's links take. */
export const dashedTx = (tx: string) => tx.replace('@', '-').replace(/\.(\d+)$/, '-$1');

/** USDC units (6 decimals) as text. */
export const usdc = (units: number, digits = 4) => (units / 1e6).toFixed(digits);

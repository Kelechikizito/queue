// Queue's x402 facilitator for Hedera `exact` payments (@x402/hedera). A provider sends it the buyer's signed USDC
// transfer; it checks the transfer pays exactly what the provider asked (verify), then adds its own signature as
// the fee payer, submits it and checks the record (settle). It is non-custodial: the money goes buyer → service in
// one transfer, and its own account only ever pays transaction fees, in HBAR.
//
//   GET  /supported   what it settles, and the fee-payer account clients must name
//   POST /verify      { x402Version, paymentPayload, paymentRequirements }
//   POST /settle      the same
//   GET  /health
//
// Its key is agents/.keys/facilitator.json (an ECDSA key with its own Hedera account, funded with a few HBAR).
// No provider process reads it. It listens on 127.0.0.1 only: providers on this machine call it, nobody else.
//
//   cd agents && node src/facilitator/main.ts            (PORT, default 4020)
//   cd agents && node src/facilitator/main.ts --address  print its address (makes the key once), to fund it

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { x402Facilitator } from '@x402/core/facilitator';
import {
  AccountId,
  Client,
  PrivateKey,
  createHederaGetTokenCustomFees,
  createHederaGetTransactionRecord,
  createHederaPreflightTransfer,
  createHederaSignAndSubmitTransaction,
  createHederaVerifyPayerSignature,
  type FacilitatorHederaSigner,
} from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/facilitator';
import { privateKeyToAccount } from 'viem/accounts';

import { loadFacilitatorKey } from '../keys.ts';
import { accountIdOf, MIRROR } from '../provider/hcs.ts';
import { meter } from '../relayer/meter.ts';
import { NETWORK } from '../provider/x402.ts';

const MAX_BODY = 256 * 1024;

export async function facilitator() {
  const hex = loadFacilitatorKey();
  const address = privateKeyToAccount(hex).address;
  let feePayer: string;
  try {
    feePayer = await accountIdOf(address);
  } catch {
    throw new Error(`the facilitator key ${address} has no Hedera account yet: send it a few HBAR (make fund-wallet WALLET=${address})`);
  }
  const key = PrivateKey.fromStringECDSA(hex.slice(2));
  const buildClient = () => Client.forTestnet().setOperator(AccountId.fromString(feePayer), key);

  const signer: FacilitatorHederaSigner = {
    getAddresses: () => [feePayer],
    signAndSubmitTransaction: createHederaSignAndSubmitTransaction(buildClient, key),
    verifyPayerSignature: createHederaVerifyPayerSignature(),
    preflightTransfer: createHederaPreflightTransfer(),
    getTokenCustomFees: createHederaGetTokenCustomFees(),
    getTransactionRecord: createHederaGetTransactionRecord(),
  };
  const f = new x402Facilitator().register(NETWORK, new ExactHederaScheme(signer, { aliasPolicy: 'reject' }));
  return { f, feePayer, address };
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv[2] === '--address') {
  console.log(privateKeyToAccount(loadFacilitatorKey()).address);
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 4020);
  const { f, feePayer, address } = await facilitator();

  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true, feePayer });
      if (req.method === 'GET' && path === '/supported') return send(res, 200, f.getSupported());
      if (req.method === 'POST' && (path === '/verify' || path === '/settle')) {
        const { paymentPayload, paymentRequirements } = JSON.parse(await readBody(req));
        if (path === '/verify') {
          const out = await f.verify(paymentPayload, paymentRequirements);
          console.log(`verify: ${out.isValid ? `ok, payer ${out.payer}` : `no, ${out.invalidReason}`}`);
          return send(res, 200, out);
        }
        const out = await f.settle(paymentPayload, paymentRequirements);
        console.log(`settle: ${out.success ? `ok, ${out.transaction}` : `no, ${out.errorReason}`}`);
        if (out.success) void meterSettlement(out.transaction, paymentRequirements.payTo);
        return send(res, 200, out);
      }
      send(res, 404, { error: 'not found' });
    } catch (err) {
      console.log(`error: ${(err as Error).message.split('\n')[0]}`);
      if (!res.headersSent) send(res, 400, { error: (err as Error).message.split('\n')[0] });
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`facilitator on http://127.0.0.1:${port}: exact on ${NETWORK}, fee payer ${feePayer} (${address})`);
  });
}

/**
 * The fee this settlement cost the facilitator, metered against the service that was paid (by its EVM address,
 * like the relayer's lines), so the service pays it back with its other gas. Read from the mirror node once the
 * transaction shows up there.
 */
async function meterSettlement(transaction: string, payTo: string): Promise<void> {
  const id = transaction.replace('@', '-').replace(/\.(\d+)$/, '-$1');
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 5_000));
    try {
      const txs = ((await (await fetch(`${MIRROR}/api/v1/transactions/${id}`)).json()) as { transactions?: { charged_tx_fee: number }[] }).transactions;
      if (!txs?.length) continue;
      const evm = ((await (await fetch(`${MIRROR}/api/v1/accounts/${payTo}`)).json()) as { evm_address: `0x${string}` }).evm_address;
      const tinybar = txs.reduce((n, t) => n + BigInt(t.charged_tx_fee), 0n);
      meter({ account: evm, payer: 'facilitator', what: 'exact settlement', tx: transaction, tinybar: tinybar.toString() });
      console.log(`  fee ${Number(tinybar) / 1e8} HBAR, metered to ${payTo}`);
      return;
    } catch {
      // the mirror node lags; try again
    }
  }
  console.log(`  could not meter the fee of ${transaction}`);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error(`body larger than ${MAX_BODY} bytes`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// The provider server: one service, behind x402.
//
//   POST /x402  { messages: [{ role, content }], max_tokens? }
//     no payment          → 402 with what the call costs at most and where to pay (PAYMENT-REQUIRED)
//     PAYMENT-SIGNATURE   → the buyer's newest voucher. Checked here (no gas); if it covers what's spent plus this
//                           call's hold, the model runs, the call is charged what it used, and the answer comes
//                           back with a receipt signed by the operator's SLH-DSA key. The receipt goes to HCS.
//
//   Started by main.ts:  cd agents && node src/provider/main.ts <agent> <service>     e.g.  alice llama-3b

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import type { Address, Hex } from 'viem';

import type { AgentKeys } from '../keys.ts';
import { Channels, CLOSE_MARGIN_SECONDS, creditOf, PaymentError, type Entry, type Service } from './channels.ts';
import { buildRequest, type Infer } from './ollama.ts';
import { costOf, holdFor } from './price.ts';
import { receiptDigest, signReceipt, textHash, type Receipt } from './receipt.ts';
import {
  decodePayment,
  encodeHeader,
  HEADER_REQUIRED,
  HEADER_RESPONSE,
  HEADER_SIGNATURE,
  NETWORK,
  SCHEME,
  X402_VERSION,
  type PaymentRequired,
  type PaymentResponse,
  type Requirements,
} from './x402.ts';

export type Provider = {
  service: Service & { usdc: Address; pricePer1k: bigint; model: string; modelHash: Hex; url: string };
  channels: Channels;
  keys: AgentKeys;
  infer: Infer;
  /** Posts a receipt to HCS (in the background). */
  publish: (receipt: Receipt, digest: Hex) => void;
  log?: (line: string) => void;
};

const MAX_BODY = 64 * 1024;
/** A voucher header is ~15 KB (the SLH-DSA signature alone is 7,856 bytes); Node's default limit is 16 KB. */
export const MAX_HEADER = 64 * 1024;

export function createProvider(p: Provider): Server {
  const log = p.log ?? console.log;
  return createServer({ maxHeaderSize: MAX_HEADER }, (req, res) => {
    handle(p, req, res, log).catch((err) => {
      log(`error: ${(err as Error).message.split('\n')[0]}`);
      if (!res.headersSent) json(res, 500, { error: 'internal error' });
    });
  });
}

async function handle(p: Provider, req: IncomingMessage, res: ServerResponse, log: (line: string) => void): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (path !== new URL(p.service.url).pathname) return json(res, 404, { error: 'not found' });
  if (req.method !== 'POST') return json(res, 405, { error: 'POST a JSON body: { messages, max_tokens? }' });

  let built: ReturnType<typeof buildRequest>;
  try {
    built = buildRequest(p.service.model, JSON.parse(await readBody(req)));
  } catch (err) {
    return json(res, 400, { error: (err as Error).message });
  }
  const { request, promptBytes } = built;
  const hold = holdFor(promptBytes, request.options.num_predict, p.service.pricePer1k);

  const header = req.headers[HEADER_SIGNATURE];
  if (typeof header !== 'string') return paymentRequired(p, res, hold, 'payment required');

  let payment: ReturnType<typeof decodePayment>;
  try {
    payment = decodePayment(header);
  } catch (err) {
    return paymentRequired(p, res, hold, (err as Error).message);
  }
  const { channelId } = payment;

  try {
    await p.channels.with(channelId, async () => {
      const entry = await p.channels.accept(channelId, payment.cumulativeAmount, payment.signature);
      if (creditOf(entry) < hold) throw new PaymentError('insufficient_credit', entry);

      const answer = await p.infer(request);
      const used = costOf(answer.promptTokens + answer.outputTokens, p.service.pricePer1k);
      const charged = used < hold ? used : hold;
      p.channels.charge(entry, charged);

      const receipt: Receipt = {
        channelId,
        serviceNode: p.service.node,
        requestHash: textHash(JSON.stringify(request)),
        outputHash: textHash(answer.text),
        modelHash: p.service.modelHash,
        cumulativeAmount: BigInt(entry.spent),
      };
      const digest = receiptDigest(p.service.chainId, p.service.escrow, receipt);
      const signature = signReceipt(digest, p.keys.secretKey);
      log(`channel ${channelId}: ${answer.promptTokens}+${answer.outputTokens} tokens, charged ${charged}, spent ${entry.spent}, credit left ${creditOf(entry)}`);

      const response: PaymentResponse = {
        success: true,
        network: NETWORK,
        payer: entry.buyer,
        transaction: '',
        extra: { channelId: channelId.toString(), charged: charged.toString(), spent: entry.spent, credit: creditOf(entry).toString() },
      };
      res.setHeader(HEADER_RESPONSE, encodeHeader(response));
      json(res, 200, {
        output: answer.text,
        usage: { promptTokens: answer.promptTokens, outputTokens: answer.outputTokens },
        charged: charged.toString(),
        request,
        receipt: {
          ...stringify(receipt),
          digest,
          signature: Buffer.from(signature).toString('base64'),
        },
      });
      p.publish(receipt, digest);
    });
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    log(`channel ${channelId}: refused, ${err.reason}`);
    return paymentRequired(p, res, hold, err.reason, channelId, err.entry);
  }
}

export function requirements(p: Provider, hold: bigint, channelId?: bigint, entry?: Entry): Requirements {
  const s = p.service;
  return {
    scheme: SCHEME,
    network: NETWORK,
    amount: hold.toString(),
    asset: s.usdc,
    payTo: s.payee,
    maxTimeoutSeconds: 300,
    extra: {
      escrow: s.escrow,
      chainId: Number(s.chainId),
      service: s.name,
      serviceNode: s.node,
      pricePer1k: s.pricePer1k.toString(),
      closeMarginSeconds: CLOSE_MARGIN_SECONDS,
      ...(channelId !== undefined && entry
        ? { channel: { id: channelId.toString(), spent: entry.spent, credit: creditOf(entry).toString() } }
        : {}),
    },
  };
}

function paymentRequired(p: Provider, res: ServerResponse, hold: bigint, error: string, channelId?: bigint, entry?: Entry): void {
  const body: PaymentRequired = {
    x402Version: X402_VERSION,
    error,
    resource: { url: p.service.url, description: `${p.service.name}: ${p.service.model}`, mimeType: 'application/json' },
    accepts: [requirements(p, hold, channelId, entry)],
  };
  res.setHeader(HEADER_REQUIRED, encodeHeader(body));
  json(res, 402, body);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

const stringify = (r: Receipt) => ({ ...r, channelId: r.channelId.toString(), cumulativeAmount: r.cumulativeAmount.toString() });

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

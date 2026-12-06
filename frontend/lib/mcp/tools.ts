// What an AI app can do with Queue over MCP: browse the directory, read one service's ENS records, and ask a
// service a paid question. Asking reuses the /demo buyer as it is (lib/demo/buyer.ts): the same ENS lookup, the same
// check that the 402 matches ENS, the same receipt check, paid from the same demo wallet under the same limits.
// One more limit here: a question may cost at most MAX_PAYMENT, since any listed service can be asked.

import 'server-only';

import { createClientHederaSigner, PrivateKey } from '@x402/hedera';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { payAndCheck, quote, type Step } from '../demo/buyer';
import { admit, done, lowBalance, MAX_QUESTION, walletBalance } from '../demo/limits';
import { listServices } from '../directory';
import { dashedTx, usdc } from '../format';
import { accountIdOf, DEMO_SERVICE, HASHSCAN, sepoliaClient, txLink } from '../queue/chain';
import { lookupService } from '../queue/ens';
import type { Tool } from './protocol';

/** The most one MCP question may cost the demo wallet: 0.05 USDC (bob's research is 0.01). */
export const MAX_PAYMENT = 50_000n;

const NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.queue\.eth$/;

export const INSTRUCTIONS =
  'Queue is a marketplace of AI services named under queue.eth. Use list_services to see what is for sale, ' +
  'lookup_service to read one service\'s ENS records, and ask_service to ask one a question. Queue pays for the ' +
  'question in USDC on Hedera testnet from its demo wallet, checks the price against ENS before paying, and checks ' +
  'the signed receipt that comes back. ask_service can take a minute or more for research.bob.queue.eth.';

function nameArg(args: Record<string, unknown>, fallback?: string): string {
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim().toLowerCase() : fallback;
  if (!name || !NAME.test(name)) throw new Error('Give a service name under queue.eth, like research.bob.queue.eth.');
  return name;
}

const listServicesTool: Tool = {
  name: 'list_services',
  title: 'List Queue services',
  description:
    'Lists every live AI service in the Queue directory: its ENS name, model, price and what it does. ' +
    'The list comes from QueueDirectory on Hedera; each record comes from the service\'s ENS name on Sepolia.',
  inputSchema: { type: 'object', properties: {} },
  async run() {
    const live = (await listServices()).filter((s) => s.live);
    const services = live.map((s) => ({ name: s.name, model: s.model, price: s.price, about: s.context, operator: s.operator }));
    const text = services.length
      ? services.map((s) => `${s.name}: ${s.price ?? 'no price'}, model ${s.model ?? 'unknown'}. ${s.about ?? ''}`.trim()).join('\n')
      : 'No services are listed right now.';
    return { text, data: { services } };
  },
};

const lookupServiceTool: Tool = {
  name: 'lookup_service',
  title: 'Read a service\'s ENS records',
  description:
    'Reads one Queue service\'s records from ENS: who gets paid on Hedera, the price, the model, the endpoint, its ' +
    'Hedera Consensus Service receipt topic, and the operator whose post-quantum key signs its receipts.',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'The service\'s ENS name, e.g. research.bob.queue.eth' } },
    required: ['name'],
  },
  async run(args) {
    const info = await lookupService(nameArg(args), sepoliaClient());
    const data = {
      name: info.name,
      price: info.priceText,
      model: info.model,
      endpoint: info.endpoint,
      payee: info.payee,
      operator: info.operator,
      receiptTopic: info.hcsTopic,
      prefersUsdcOnHedera: info.prefersUsdc,
    };
    const text = [
      `${info.name} charges ${info.priceText} and runs ${info.model}.`,
      `Paid to ${info.payee} on Hedera. Called at ${info.endpoint}.`,
      `Receipts are signed by ${info.operator}'s post-quantum (SLH-DSA) key${info.hcsTopic ? ` and logged to HCS topic ${info.hcsTopic}` : ''}.`,
    ].join('\n');
    return { text, data };
  },
};

/** `visitor` is the caller's IP, for the demo wallet's per-visitor limit. */
const askServiceTool = (visitor: string): Tool => ({
  name: 'ask_service',
  title: 'Ask a Queue service (paid)',
  description:
    'Asks a Queue service a question and returns its answer. Queue looks the service up in ENS, checks that its ' +
    'price matches ENS, pays it in USDC on Hedera testnet from Queue\'s demo wallet, and checks that the answer\'s ' +
    'receipt is signed by the operator\'s post-quantum key. Returns the answer, the payment transaction and the ' +
    `receipt. Defaults to ${DEMO_SERVICE}, which hires another agent to answer (about a minute).`,
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: `The question, under ${MAX_QUESTION} characters` },
      name: { type: 'string', description: `The service's ENS name. Default: ${DEMO_SERVICE}` },
    },
    required: ['question'],
  },
  async run(args) {
    const question = typeof args.question === 'string' ? args.question.trim() : '';
    if (!question) return { text: 'Give a question.', isError: true };
    if (question.length > MAX_QUESTION) return { text: `Keep the question under ${MAX_QUESTION} characters.`, isError: true };
    const name = nameArg(args, DEMO_SERVICE);

    const key = process.env.DEMO_WALLET_KEY as Hex | undefined;
    if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return { text: 'The demo wallet is not set up on this server.', isError: true };
    const payer = await accountIdOf(privateKeyToAccount(key).address);
    const low = lowBalance(await walletBalance(payer));
    if (low) return { text: low, isError: true };

    const listed = (await listServices()).some((s) => s.live && s.name === name);
    if (!listed) return { text: `${name} isn't a live service in the Queue directory. Try list_services.`, isError: true };

    const refused = admit(visitor);
    if (refused) return { text: refused, isError: true };
    const steps: Step[] = [];
    try {
      const q = await quote(name, question, (s) => steps.push(s));
      if (BigInt(q.offer.amount) > MAX_PAYMENT) {
        return { text: `${name} asks ${usdc(Number(q.offer.amount))} USDC for this; Queue's demo wallet pays at most ${usdc(Number(MAX_PAYMENT))} per question. Nothing was paid.`, isError: true };
      }
      const signer = createClientHederaSigner(payer, PrivateKey.fromStringECDSA(key.slice(2)), { network: 'hedera:testnet' });
      await payAndCheck(q, signer, (s) => steps.push(s));
    } finally {
      done();
    }

    const paid = steps.find((s) => s.step === 'paid');
    const answer = steps.find((s) => s.step === 'answer');
    const receipt = steps.find((s) => s.step === 'receipt');
    const offer = steps.find((s) => s.step === 'offer');
    if (!paid || !answer || !receipt || !offer) throw new Error('the call ended without an answer and a checked receipt');
    const payment = txLink(dashedTx(paid.tx));
    return {
      text: [
        answer.output,
        '',
        `Paid ${usdc(Number(offer.amount))} USDC to ${name} on Hedera: ${payment}`,
        `Receipt ${receipt.digest} checked: signed by ${receipt.signer}'s post-quantum key in ENS.`,
      ].join('\n'),
      data: {
        service: name,
        answer: answer.output,
        paidUsdc: usdc(Number(offer.amount)),
        payment,
        receipt: { digest: receipt.digest, signer: receipt.signer, modelHash: receipt.modelHash },
        hashscan: HASHSCAN,
      },
    };
  },
});

export const queueTools = (visitor: string): Tool[] => [listServicesTool, lookupServiceTool, askServiceTool(visitor)];

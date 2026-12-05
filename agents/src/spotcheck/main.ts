// The spot-checker: takes an answer a buyer kept (agents/.keys/answers/), re-runs its exact request twice on its own
// Ollama, and if the provider signed an output the model doesn't give, proves it on Hedera and takes its bond:
//   1. the provider's receipt signature, checked in steps on SlhDsaStepVerifier (CTX_RECEIPT), so the chain knows
//      the provider really signed that output;
//   2. BondManager.slash(account, receipt, the re-run's output hash), from the spot-checker's key.
// The Namer sees `Slashed` and takes the provider's services off Queue.
//
//   cd agents && node src/spotcheck/main.ts [answer file | --latest] [--slash]
// Without --slash it only reports. The spot-checker's key is the relayer's (BondManager owner: make set-spot-checker).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { hexToBytes, parseAbi, type Address, type Hex } from 'viem';
import { hederaTestnet } from 'viem/chains';

import { loadRelayerKey } from '../keys.ts';
import { BOND_MANAGER } from '../namer/config.ts';
import { modelHash, ollama, type OllamaRequest } from '../provider/ollama.ts';
import { CTX_RECEIPT, receiptDigest, type Receipt } from '../provider/receipt.ts';
import { ESCROW } from '../provider/chain.ts';
import { GAS_PAD_DEN, GAS_PAD_NUM, hederaClients, proveInSteps } from '../relayer/relay.ts';
import { verdict, type Evidence } from './check.ts';

const bondAbi = parseAbi([
  'struct Receipt { uint256 channelId; bytes32 serviceNode; bytes32 requestHash; bytes32 outputHash; bytes32 modelHash; uint256 cumulativeAmount; }',
  'function slash(address account, Receipt receipt, bytes32 checkedOutputHash)',
  'function bondOf(address account) view returns (uint256)',
  'function receiptDigest(Receipt receipt) view returns (bytes32)',
  'function isSlashed(bytes32 digest) view returns (bool)',
]);
const accountAbi = parseAbi(['function publicKey() view returns (bytes)']);

const ANSWERS = fileURLToPath(new URL('../../.keys/answers/', import.meta.url));

function load(arg: string | undefined): Evidence {
  let file = arg;
  if (!file || file === '--latest') {
    const all = readdirSync(ANSWERS).filter((f) => f.endsWith('.json')).map((f) => ANSWERS + f);
    if (!all.length) throw new Error('no kept answers: buy one first (make buy-exact)');
    file = all.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  }
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const r = raw.receipt;
  const receipt: Receipt = { ...r, channelId: BigInt(r.channelId), cumulativeAmount: BigInt(r.cumulativeAmount) };
  return { ...raw, receipt };
}

const args = process.argv.slice(2);
const e = load(args.find((a) => !a.startsWith('--slash')));
console.log(`answer from ${e.service} (account ${e.account}), receipt ${e.digest.slice(0, 18)}…`);
if (receiptDigest(296n, ESCROW, e.receipt) !== e.digest) throw new Error('kept receipt does not match its digest');

const trusted = await modelHash(e.request.model).catch(() => undefined);
const rerun = async () => (await ollama(e.request as OllamaRequest)).text;
const reruns: [string, string] = [await rerun(), await rerun()];
const v = verdict(e, trusted, reruns);

if (v.kind === 'honest') {
  console.log('honest: the re-run gives the signed output');
} else if (v.kind === 'uncheckable') {
  console.log(`can't check: ${v.reason}`);
} else {
  console.log(`LIE: signed output ${v.claimed.slice(0, 18)}…, the model gives ${v.checked.slice(0, 18)}…`);
  console.log(`  provider said: ${e.output.replace(/\s+/g, ' ').slice(0, 160)}`);
  console.log(`  model says:    ${reruns[0].replace(/\s+/g, ' ').slice(0, 160)}`);
  if (!args.includes('--slash')) {
    console.log('run again with --slash to take its bond');
  } else {
    const { publicClient, wallet } = hederaClients(loadRelayerKey());
    const bond = await publicClient.readContract({ address: BOND_MANAGER, abi: bondAbi, functionName: 'bondOf', args: [e.account as Address] });
    if (bond === 0n) throw new Error('no bond left to take');
    if (await publicClient.readContract({ address: BOND_MANAGER, abi: bondAbi, functionName: 'isSlashed', args: [e.digest] })) throw new Error('already slashed');
    const onChain = await publicClient.readContract({ address: BOND_MANAGER, abi: bondAbi, functionName: 'receiptDigest', args: [e.receipt] });
    if (onChain !== e.digest) throw new Error('BondManager computes another digest: is it for this escrow?');

    console.log('1. the provider\'s receipt signature, checked in steps');
    const pk = await publicClient.readContract({ address: e.account as Address, abi: accountAbi, functionName: 'publicKey' });
    // The proof is the accused's cost: it's what its lie made necessary.
    await proveInSteps(publicClient, wallet, hexToBytes(pk), hexToBytes(e.digest), CTX_RECEIPT, Buffer.from(e.signature, 'base64'), console.log, e.account as Address);

    console.log(`2. slash its bond of ${Number(bond) / 1e6} USDC`);
    const args2 = [e.account as Address, e.receipt, v.checked] as const;
    const gas = await publicClient.estimateContractGas({ address: BOND_MANAGER, abi: bondAbi, functionName: 'slash', args: args2, account: wallet.account! });
    const tx = await wallet.writeContract({ address: BOND_MANAGER, abi: bondAbi, functionName: 'slash', args: args2, account: wallet.account!, chain: hederaTestnet, gas: (gas * GAS_PAD_NUM) / GAS_PAD_DEN });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: tx, timeout: 120_000 });
    if (receipt.status !== 'success') throw new Error(`slash reverted: ${tx}`);
    console.log(`slashed: https://hashscan.io/testnet/transaction/${tx as Hex}`);
    console.log('the Namer delists its services and removes their names on its next pass');
  }
}

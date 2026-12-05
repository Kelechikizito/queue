// The records an operator's owner wallet adds to names that already exist. The Namer writes them for new names
// at registration; names registered before a record was added need the owner (QueueRegistrar granted the owner
// these keys). Today: ENSIP-31 `payment-preference` on the operator and each of its services.
//
// Prints "<resolver> <multicall calldata>" for `cast send`, so the owner signs with its own keystore:
//   cd agents && node src/ens/ownerRecords.ts <agent>          (make ens-records AGENT=bob)

import { readFileSync } from 'node:fs';

import { encodeFunctionData, parseAbi } from 'viem';

import { PARENT, REGISTRAR } from '../namer/config.ts';
import { paymentPreferenceRecord } from '../namer/records.ts';
import { validate } from '../namer/registration.ts';
import { sepoliaClient } from './hederaAddress.ts';

const agent = process.argv[2];
if (!agent) throw new Error('usage: node src/ens/ownerRecords.ts <agent>');

const reg = validate(JSON.parse(readFileSync(new URL(`../../registrations/${agent}.json`, import.meta.url), 'utf8')));
const operator = `${reg.queue.label}.${PARENT}`;
const names = [operator, ...reg.queue.services.map((s) => `${s.label}.${operator}`)];

const client = sepoliaClient(process.env.SEPOLIA_RPC_URL);
const { resolver } = await client.readContract({
  address: REGISTRAR,
  abi: parseAbi(['struct Operator { address registry; address resolver; }', 'function operatorOf(string label) view returns (Operator)']),
  functionName: 'operatorOf',
  args: [reg.queue.label],
});
if (resolver === '0x0000000000000000000000000000000000000000') throw new Error(`${operator} isn't registered`);

const calldata = encodeFunctionData({
  abi: parseAbi(['function multicall(bytes[] calls) returns (bytes[])']),
  functionName: 'multicall',
  args: [names.map(paymentPreferenceRecord)],
});
console.error(`payment-preference (USDC on Hedera testnet) on ${names.join(', ')}, through resolver ${resolver}`);
console.log(`${resolver} ${calldata}`);

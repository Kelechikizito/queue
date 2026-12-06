// ENSIP-28 step 1, before the account exists: the operator signs its consent to be listed under its name, with its
// SLH-DSA key, and the relayer checks that signature in steps on the step verifier. The account's address is known
// in advance (CREATE2: `make account-of`), and the verifier records "this key signed this message" whoever owns
// the key. Once the factory creates the account, its isValidSignature says yes, and the Namer writes the records.
//
//   cd agents && node src/operator/consent.ts <agent> <account it will get>
//   (make consent AGENT=alice computes the account for you, from the same POLICY and GUARDIAN as create-agent)

import { readFileSync } from 'node:fs';

import { bytesToHex, getAddress, hexToBytes } from 'viem';

import { CTX_ERC1271 } from '../account/message.ts';
import { consentDigest, CONSENT_EXPIRES_AT, consentMessageKey } from '../ens/consent.ts';
import { loadAgent, loadRelayerKey } from '../keys.ts';
import { PARENT } from '../namer/config.ts';
import { validate } from '../namer/registration.ts';
import { sign, verify } from '../pq/slhDsa.ts';
import { hederaClients, proveInSteps } from '../relayer/relay.ts';

const [agent, accountArg] = process.argv.slice(2);
if (!agent || !accountArg) throw new Error('usage: node src/operator/consent.ts <agent> <account>');
const account = getAddress(accountArg);

const reg = validate(JSON.parse(readFileSync(new URL(`../../registrations/${agent}.json`, import.meta.url), 'utf8')));
const name = `${reg.queue.label}.${PARENT}`;
const keys = loadAgent(agent);
const pk = bytesToHex(keys.publicKey);

const digest = consentDigest(name, account);
console.log(`ENSIP-28 consent: ${name} may list ${account} (Hedera 296) until ${new Date(Number(CONSENT_EXPIRES_AT) * 1000).toISOString().slice(0, 10)}`);
console.log(`  digest ${digest}`);

const message = hexToBytes(digest);
const sig = sign(message, keys.secretKey, CTX_ERC1271);
if (!verify(sig, message, keys.publicKey, CTX_ERC1271)) throw new Error('the signature does not verify locally');

const { publicClient, wallet } = hederaClients(loadRelayerKey());
await proveInSteps(publicClient, wallet, keys.publicKey, message, CTX_ERC1271, sig, console.log, account);
console.log(`  checked on Hedera: step verifier messageKey ${consentMessageKey(pk, digest)}`);
console.log(`done: now create the account (make create-agent AGENT=${agent}); the Namer writes accounts[296] and its proof`);

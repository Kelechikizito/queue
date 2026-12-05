// Sets one of a service's own ENS records with the operator's record key: its price, description, or x402
// endpoint. Those three are all the record key may write; addresses and payment records stay with the owner.
// Used to point a service at its public URL (a tunnel, or later the hosted deploy) and to set a price by hand.
//
//   cd agents && SEPOLIA_RPC_URL=… node src/ens/setRecord.ts <agent> <service> <key> <value>
//   e.g.  node src/ens/setRecord.ts bob research 'agent-endpoint[x402]' https://….trycloudflare.com/x402

import { loadRecordKey } from '../keys.ts';
import { parsePrice } from '../provider/price.ts';
import { ensTextWriter, RECORD_KEY_TEXTS } from '../swarm/reprice.ts';
import { sepoliaClient } from './hederaAddress.ts';

const [agent, service, key, value] = process.argv.slice(2);
if (!agent || !service || !key || value === undefined) throw new Error('usage: node src/ens/setRecord.ts <agent> <service> <key> <value>');
if (!(RECORD_KEY_TEXTS as readonly string[]).includes(key)) throw new Error(`the record key may set only ${RECORD_KEY_TEXTS.join(', ')}`);
if (key === 'queue.price') parsePrice(value);
if (key === 'agent-endpoint[x402]' && !/^https?:\/\/\S+$/.test(value)) throw new Error('the endpoint must be an http(s) URL');
const rpc = process.env.SEPOLIA_RPC_URL;
if (!rpc) throw new Error('set SEPOLIA_RPC_URL');

const write = await ensTextWriter(sepoliaClient(rpc), rpc, loadRecordKey(agent), agent, service, key as (typeof RECORD_KEY_TEXTS)[number]);
const tx = await write(value);
console.log(`${service}.${agent}.queue.eth ${key} = ${value}`);
console.log(`https://sepolia.etherscan.io/tx/${tx}`);

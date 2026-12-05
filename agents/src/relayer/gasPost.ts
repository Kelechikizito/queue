// Where an agent's gas collections are logged: the HCS topic of its first service with one, next to its sales.

import { readFileSync } from 'node:fs';

import { loadRelayerKey } from '../keys.ts';
import { PARENT } from '../namer/config.ts';
import { validate } from '../namer/registration.ts';
import { hcsClient, post as postHcs, postQueue } from '../provider/hcs.ts';

export async function gasPoster(agent: string): Promise<{ post?: (line: string) => void; service?: string }> {
  const reg = validate(JSON.parse(readFileSync(new URL(`../../registrations/${agent}.json`, import.meta.url), 'utf8')));
  const svc = reg.queue.services.find((s) => s.hcsTopic);
  if (!svc?.hcsTopic) return {};
  const { client } = await hcsClient(loadRelayerKey());
  const enqueue = postQueue((m) => postHcs(client, svc.hcsTopic!, m), console.log);
  return { post: (line) => void enqueue(line), service: `${svc.label}.${reg.queue.label}.${PARENT}` };
}

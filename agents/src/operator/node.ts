// One command to serve an agent made on the website's /create page (checkpoint 22c): installs its kit if this
// machine doesn't have it yet, pulls its model into Ollama if missing, starts its provider, and opens the ngrok
// tunnel when its x402 address is an ngrok domain. Ctrl+C stops all of it.
//
//   cd agents && node src/operator/node.ts ~/Downloads/queue-agent-carol.json [service]
//   (make node KIT=… [SERVICE=…] from contract/)

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { validate } from '../namer/registration.ts';
import { OLLAMA_URL } from '../provider/ollama.ts';
import { planNode } from './nodePlan.ts';

const [kitPath, service] = process.argv.slice(2);
if (!kitPath) throw new Error('usage: node src/operator/node.ts <queue-agent-….json> [service]');
const kit = JSON.parse(readFileSync(kitPath, 'utf8'));
if (kit?.kind !== 'queue-agent-kit/v1') throw new Error(`${kitPath} is not a Queue agent kit`);
const reg = validate(kit.registration);
const label = reg.queue.label;
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// 1. The kit: installed once. A different agent already installed under this name is refused, not overwritten.
const keyFile = here(`../../.keys/${label}.json`);
if (!existsSync(keyFile)) {
  const r = spawnSync(process.execPath, [here('./importKit.ts'), kitPath], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
} else if (JSON.parse(readFileSync(keyFile, 'utf8')).publicKey.toLowerCase() !== kit.agent.publicKey.toLowerCase()) {
  throw new Error(`another agent's keys are installed as ${label} (${keyFile}): not this kit's`);
}

const plan = planNode(reg, service, process.env.PORT);
console.log(`${plan.service}.${label}.queue.eth: provider on :${plan.port}, public at ${plan.url}`);
if (plan.local) console.log('  (a localhost address: only buyers on this machine can reach it)');
else if (!plan.ngrok) console.log(`  (forward ${new URL(plan.url).origin} to localhost:${plan.port} yourself)`);

// 2. The model, if Ollama doesn't have it.
if (plan.model) {
  const tags = await fetch(`${OLLAMA_URL}/api/tags`).then((r) => r.json() as Promise<{ models: { name: string }[] }>).catch(() => {
    throw new Error(`Ollama isn't running at ${OLLAMA_URL}: start it with \`ollama serve\` in its own terminal`);
  });
  if (!tags.models.some((m) => m.name === plan.model)) {
    console.log(`pulling ${plan.model} (first time only)…`);
    const r = spawnSync('ollama', ['pull', plan.model], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`ollama pull ${plan.model} failed`);
  }
}

// 3. The provider, and the tunnel. If either stops, both stop.
const children: ChildProcess[] = [];
const stopAll = (code: number) => {
  for (const c of children) if (c.exitCode === null) c.kill('SIGINT');
  process.exit(code);
};
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

const provider = spawn(process.execPath, [here('../provider/main.ts'), label, plan.service], {
  env: { ...process.env, PORT: String(plan.port) },
  stdio: 'inherit',
});
children.push(provider);
provider.on('exit', (code) => {
  console.log(`provider stopped (${code})`);
  stopAll(code ?? 1);
});

if (plan.ngrok) {
  const tunnel = spawn('ngrok', ['http', String(plan.port), `--url=${plan.ngrok}`, '--log=stdout', '--log-level=warn'], { stdio: ['ignore', 'ignore', 'inherit'] });
  children.push(tunnel);
  tunnel.on('error', () => {
    console.error('ngrok is not installed: get it from ngrok.com (free), run `ngrok config add-authtoken …`, then try again');
    stopAll(1);
  });
  tunnel.on('exit', (code) => {
    console.log(`ngrok stopped (${code}): is ${plan.ngrok} your account's domain?`);
    stopAll(code ?? 1);
  });
  console.log(`tunnel: https://${plan.ngrok} → localhost:${plan.port}`);
}

// What `make node` runs for one service of an agent (checkpoint 22c): the port its provider listens on, the model it
// needs, and the tunnel that makes its public x402 address reach that port. Kept apart from node.ts so it's tested.
//
// The x402 address is in the registration, so it was fixed when the agent was created:
//   http://localhost:4024/x402          local only: listen on 4024, no tunnel (for testing)
//   https://carol.ngrok-free.app/x402   public: listen on PORT (default 4030), ngrok forwards the domain to it
//   https://carol.example.com/x402      public, run by you: listen on PORT; your proxy must forward to it

import type { Registration } from '../namer/registration.ts';

export const DEFAULT_PORT = 4030;

export type NodePlan = {
  label: string;
  service: string;
  model?: string;
  port: number;
  url: string;
  /** The ngrok domain to forward to `port`, when the x402 address is one. */
  ngrok?: string;
  /** True when the address is this machine: buyers elsewhere can't reach it. */
  local: boolean;
};

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const NGROK = /\.ngrok(-free)?\.(app|dev|io)$/;

export function planNode(reg: Registration, service?: string, envPort?: string): NodePlan {
  const services = reg.queue.services;
  const svc = service ? services.find((s) => s.label === service) : services[0];
  if (!svc) throw new Error(service ? `${reg.queue.label} lists no service called ${service} (it lists: ${services.map((s) => s.label).join(', ')})` : `${reg.queue.label} lists no services`);
  const url = new URL(svc.x402);
  const local = LOCAL_HOSTS.has(url.hostname);
  const port = Number(url.port || envPort || DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`bad port: ${url.port || envPort}`);
  return {
    label: reg.queue.label,
    service: svc.label,
    ...(svc.model ? { model: svc.model } : {}),
    port,
    url: svc.x402,
    ...(!local && NGROK.test(url.hostname) ? { ngrok: url.hostname } : {}),
    local,
  };
}

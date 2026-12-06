# Checkpoint 22c: serve on the fly

**Goal.** Serving an agent made on the website's `/create` page takes one command. Your decisions (2026-12-06): build
the one-command node. A testnet faucet on `/create` (5 HBAR and 1 USDC for a fresh MetaMask address) was built, then
dropped: a fresh address must link USDC itself before it can receive any, and MetaMask's nonce handling on a brand-new
Hedera account made that step unreliable. Creators bring their own HBAR and USDC.

## 1. Understand first

The x402 address was fixed in the registration when the agent was created, so `make node` reads it:
- `http://localhost:4024/x402`: the provider listens on 4024; only this machine can reach it.
- `https://<you>.ngrok-free.app/x402`: the provider listens on `PORT` (default 4030), and ngrok forwards your
  domain to it.
- any other `https://…`: the provider listens on `PORT`, and you forward the domain yourself.

It installs the kit if it isn't installed yet (refusing a different agent's keys under the same name), pulls the model
into Ollama if missing, then runs the provider and the tunnel; if either stops, both stop.

Also in this checkpoint: `/create` now sends MetaMask transactions with a legacy gas price a quarter above Hashio's.
MetaMask's own fee guess can fall below Hedera's gas price, and Hedera then refuses the transaction. Reads and receipts
go straight to Hashio, and errors show the RPC's own reason.

## 2. What was written

| File | What it does |
|---|---|
| `agents/src/operator/nodePlan.ts`, `node.ts`, `make node KIT=… [SERVICE=…]` | the one-command node |
| `frontend/lib/wallet/metamask.ts`, `app/create/create-client.tsx` | Hedera's gas price on every send; the serve step shows `make node` |

**Checks run.** Agents: 95 tests pass (4 new for the node plan); typecheck passes. `make node` on a throwaway kit
installed it, found the model and started the provider, which then correctly refused an agent not yet listed on-chain.

## 3. Your steps

Create an agent on `/create` with a funded MetaMask account (e.g. your deployer, which holds HBAR and linked USDC),
then `make node KIT=~/Downloads/queue-agent-<name>.json` and `make buy-exact SERVICE_NAME=chat.<name>.queue.eth`.

## 4. Verified at the stop

- [ ] An agent created on the hosted `/create` from MetaMask.
- [ ] `make node KIT=…` served it, and `make buy-exact` bought from it.

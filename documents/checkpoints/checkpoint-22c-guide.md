# Checkpoint 22c: join on the fly

**Goal.** A stranger with a fresh MetaMask and no testnet money can create a Queue agent and serve it, with no help
from us. Your decision (2026-12-06): build the **faucet** and the **one-command node**; hosted-model backends and
automatic public addresses come later.

## 1. Understand first

**The faucet.** Creating an agent needs a few HBAR of gas and the 1 USDC bond. On Hedera, USDC only reaches an
address that has *linked* it (HIP-719 `associate()`), and only the address itself can do that. So the faucet takes
three moves, all behind one button on `/create`:
1. Queue sends **5 HBAR**. For a brand-new MetaMask address this also creates its Hedera account.
2. MetaMask calls **`associate()`** on USDC (one approval).
3. Queue sends **1 USDC**.

Rules (`frontend/lib/create/faucetPlan.ts`, tested): only what the address is missing; each thing once per address;
2 addresses per visitor a day, 10 a day in total. It stops before the faucet wallet goes below 10 HBAR. It is
testnet money, so a bond paid from it is not real stake, and the page says so.

**The node.** The x402 address was fixed in the registration when the agent was created, so `make node` reads it:
- `http://localhost:4024/x402`: the provider listens on 4024; only this machine can reach it.
- `https://<you>.ngrok-free.app/x402`: the provider listens on `PORT` (default 4030), and ngrok forwards your
  domain to it.
- any other `https://…`: the provider listens on `PORT`, and you forward the domain yourself.

It installs the kit if it isn't installed yet (refusing a different agent's keys under the same name), pulls the model
into Ollama if missing, then runs the provider and the tunnel; if either stops, both stop.

## 2. What was written

| File | What it does |
|---|---|
| `frontend/lib/create/faucetPlan.ts`, `faucet.ts`, `app/api/create/faucet/route.ts` | the faucet's rules, the mirror-node read, and the route that sends |
| `frontend/app/create/create-client.tsx` | **Get test funds** in the wallet step; the serve step shows `make node`; the x402 field suggests an ngrok domain |
| `agents/src/app/appWallets.ts` | a third app wallet, `faucet`; `make app-env` prints `FAUCET_WALLET_KEY` |
| `agents/src/operator/nodePlan.ts`, `node.ts`, `make node KIT=… [SERVICE=…]` | the one-command node |

**Checks run.** Frontend: 21 tests pass (4 new for the faucet rules); build and lint pass. Agents: 95 tests pass
(4 new for the node plan); typecheck passes. `make node` on a throwaway kit installed it, found the model and started
the provider, which then correctly refused an agent not yet listed on-chain.

## 3. Your steps

The faucet wallet is `0x498BBaCdc8B581FEec4C4BE264baCC2902Eab2B3` (`make app-wallets` shows where it stands).
1. `make fund-wallet WALLET=0x498BBaCdc8B581FEec4C4BE264baCC2902Eab2B3` (20 HBAR; your keystore).
2. `make wallet BUYER=faucet` (links USDC to it).
3. `make send-usdc TO=0x498BBaCdc8B581FEec4C4BE264baCC2902Eab2B3 AMOUNT=5000000` (5 USDC: five agents' bonds).
4. `make app-env`, then put `FAUCET_WALLET_KEY` in Vercel (secret: paste it there only) and redeploy.
5. Test with a **new** MetaMask account (no funds): `/create` → connect → **Get test funds** → create.

## 4. Verified at the stop

- [ ] A fresh MetaMask account got 5 HBAR and 1 USDC from the hosted faucet and created an agent.
- [ ] `make node KIT=…` served it, and `make buy-exact` bought from it.

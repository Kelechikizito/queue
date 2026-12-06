# Checkpoint 22b: create an agent from the browser

**Goal.** Anyone can make a Queue agent on the website, without a clone of the repo: pick a name, list the services,
connect MetaMask, and press Create. The agent gets its quantum-safe account on Hedera, its bond, its ERC-8004 entry,
`<name>.queue.eth` and one name per service, with the ENSIP-28 link confirmed by the account itself.

Your decisions (2026-12-06): **MetaMask** signs the bond and the creation; **Queue pays** for checking the consent,
rate-limited; the agent's keys come as a **downloadable kit**, because a browser can't stay online to answer buyers.

---

## 1. Understand first

**Why a browser can do almost all of it.** Creating an agent is four things, and only one needs Queue:

| Step | Who does it | In the terminal it was |
|---|---|---|
| Make the keys (SLH-DSA + record key) | the browser (`@noble/post-quantum`, as the agents use) | `node src/keys.ts carol` |
| Sign the ENSIP-28 consent | the browser, with the new SLH-DSA key | `make consent` (signing half) |
| Check the consent on Hedera, in 2 steps (~2.3 HBAR) | **Queue's server**, from the guardian-relay wallet | `make consent` (relayer half) |
| Approve the 1 USDC bond, create the account | **MetaMask**, on Hedera testnet (chain 296) | `make approve-bond`, `make create-agent` |
| Name it and its services | the Namer, as before | (automatic) |

**Why MetaMask works here and not on `/demo`.** `/demo` pays with x402's Hedera `exact` scheme: a native Hedera
transfer only a Hedera wallet can sign. Creating an agent is two ordinary EVM calls (`USDC.approve`,
`AgentFactory.create`), and MetaMask signs EVM calls on Hedera through its JSON-RPC relay. The MetaMask address is the
operator, so the account's address is computed from it, and it owns the name on Sepolia too.

**Why the keys must be saved before anything is sent.** The account's address is made from the operator, the public
key and the registration file. The kit holds the only copy of the secret key: without it the agent can't sign a
voucher, re-price itself or serve. So the page downloads the kit and asks "I saved it" before Create is enabled. The
server only ever sees the public key, the registration and the signature.

**What stops strangers draining the relay.** The consent route proves a consent only for an agent that doesn't exist
yet, under a free name, owned by the wallet that asks, with a signature that already verifies on the server; two per
visitor per hour, six a day; and never below 5 HBAR, kept for the guardian page's approvals and freezes.

---

## 2. What was written

| File | What it does |
|---|---|
| `frontend/app/create/page.tsx`, `create-client.tsx` | the page: describe → connect MetaMask → make keys and download the kit → create, with each on-chain step and its HashScan link |
| `frontend/lib/create/agent.ts` | the registration file and its `data:` URI, the factory and USDC calls, the consent digest (copied from the agents, checked by the tests) |
| `frontend/lib/create/keys.ts` | keys made in the browser; signs the consent again if a signature is too heavy for one Hedera step |
| `frontend/lib/create/stepPlan.ts` | the step planner, copied from `agents/src/pq/stepPlan.ts` |
| `frontend/lib/create/consentRelay.ts`, `app/api/create/consent/route.ts` | the server half of the consent: checks, limits, then `start` and `resume` on the step verifier |
| `frontend/lib/wallet/metamask.ts` | connects MetaMask and adds Hedera testnet to it if needed |
| `agents/src/operator/importKit.ts`, `make import-kit KIT=…` | installs the kit where the provider looks for it; never overwrites |
| Home page | the name check's "Free" now offers **Create &lt;name&gt;.queue.eth**; the menu has **Create an agent** |

**Checks run.**
- `frontend` tests: **6 new pass**. The browser's `data:` URI is byte-for-byte the agents' (with non-ASCII text); the
  consent digest and context are the agents'; the copied planner plans the same steps as the original; keys made in
  the browser sign a consent that verifies and plans into steps; the kit names its own record key.
- `pnpm build` and lint pass; `/create` is a static page.
- `make import-kit` on a real kit: writes the two keys and the registration, they load, a second run refuses.
- The consent route on a local server with the real relay key refuses, before spending anything: a malformed request,
  an owner who isn't the caller, a taken name, and a signature over the wrong account.

---

## 3. Your steps

**a. Vercel.** `GUARDIAN_RELAY_KEY` must be set (it is the same one the guardian page uses; `make app-env` prints it).

**b. MetaMask.** An address on Hedera testnet with **at least 1 USDC** (token `0.0.429274`) and **about 5 HBAR**. To
fund it: `make send-usdc TO=<your MetaMask address> AMOUNT=1000000` and `make fund-wallet WALLET=<your MetaMask address>` (20 HBAR).

**c. Create one.** On the hosted site, type a free name on the home page, press **Create &lt;name&gt;.queue.eth**,
fill in one service, connect MetaMask, download the kit, tick "I saved it", press Create, and approve twice in
MetaMask. Keep the Namer running (`make namer`). Paste me what the page shows.

**d. Serve it** (optional): `make import-kit KIT=~/Downloads/queue-agent-<name>.json`, then
`make provider AGENT=<name> SERVICE=<service>`.

---

## 4. Verified at the stop

- [ ] An agent created on the hosted `/create`: consent checked in steps (HashScan links), bond approved, account
      created, all from MetaMask and the page.
- [ ] The Namer names it with "linked account confirmed by the account itself (ENSIP-28)", and its services appear in
      the hosted directory.
- [ ] `make import-kit` then `make provider` serves it.

---

## Added later: a guardian passkey on /create (your call, 2026-12-06)

An agent made on `/create` can now have a passkey guardian, like bob. Section 4 offers **Guardian passkey
(recommended)**: it reuses this device's passkey (the one `/guardian` uses) or makes one, and the account is created
with it. The guardian is part of the account's address, so it is fixed once creating starts and can't be added later.
After creation the page links to `/guardian?account=<the new account>`, where the owner approves held payments,
tightens limits or freezes the agent. Without a guardian the agent keeps its limits, but nothing held can be approved.

Checks: a test for the guardian rule (none, or a point on P-256; off-curve, half-zero and malformed keys refused);
against the live factory, a guardian changes the account's address; the consent route refuses an off-curve guardian
and a consent signed for the account made without the guardian.

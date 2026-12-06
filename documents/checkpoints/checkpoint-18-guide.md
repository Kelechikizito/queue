# Checkpoint 18: the app

Goes with [build-plan.md](../build-plan.md) Checkpoint 18 (was 18–20). Claude writes it. You run the hosting steps
(ngrok, Vercel) and fund the demo wallet. The contracts don't change here.

**Goal.** One hosted web app that shows Queue working, live, to someone who has never heard of it: what services
exist, a real paid call with its receipt checked, and the human's controls. ENS only accepts a submission with a
**live demo link**, so this is that link.

---

## 1. Understand first

**Three pages, one app.** A Next.js app in `frontend/`, hosted on Vercel.

| Page | What it shows | Where its data comes from |
|---|---|---|
| **Directory** `/` | every live service: name, model, price, endpoint, who signs its receipts, payment preference | `QueueDirectory` on Hedera (which services are listed) + ENS on Sepolia (each one's records) |
| **Live demo** `/demo` | ask bob's research swarm a question; watch: look up in ENS → 402 checked against ENS → pay → answer → receipt checked | the app's server, acting as an outside buyer |
| **Guardian** `/guardian` | sign up a passkey, see held calls, approve / reject, freeze; bob's earnings and costs | the account contract, and bob's HCS topic |

**What runs where.** Vercel can't run Ollama, so the agents stay on your Mac. Only the app moves.

```
Vercel (the app)                                   your Mac
  /            reads Hedera + ENS                  alice's provider  :4021 ─┐
  /demo  ──▶ server pays from the demo wallet ──▶  ngrok fixed domain ──▶ bob's swarm :4022 ──▶ alice
  /guardian    reads the account; the guardian      facilitator :4020 (localhost only)
               relay sends passkey signatures       Ollama
```

**The demo wallet (your choice: house wallet).** Most visitors have no Hedera testnet USDC, so the app's server pays
for them from a small plain wallet, `demo`, made like carol's. It is an ordinary outside buyer: it uses the stock
`@x402/hedera` `exact` client and makes the same four checks as `agents/src/buyer/exact.ts`. The page says plainly
that it's a demo wallet, and links the quickstart for paying from your own account. Limits, so nobody can drain it:

- 3 questions per visitor per hour, and 40 a day in total (0.40 USDC at 0.01 each);
- the server stops when the wallet holds less than 0.05 USDC or 2 HBAR;
- only `research.bob.queue.eth` and the services the directory lists can be asked; questions stop at 500 characters.

Every demo payment is real: a Hedera transaction on HashScan, a sale line on bob's HCS topic, and real revenue for bob.

**A fixed address for bob (your choice: ngrok).** The Cloudflare quick tunnel changed its URL on every start, and ENS
then pointed at a dead link. A free ngrok account gets one fixed domain (`cross-unknown-saffron.ngrok-free.dev`). We set ENS to it
once, and it survives restarts. `make tunnel` switches to ngrok.

**Streaming the steps.** A research answer takes about a minute. The demo's server sends each step as soon as it
happens, one line of JSON at a time, so the page fills in step by step instead of sitting there for a minute.

**The guardian page (your choice: build now, live at 22).** The passkey contract code from checkpoints 15–16 deploys
at 22. Until then the page runs against that code but says "arrives with the redeploy" on testnet. What it does:

1. **Sign up a passkey.** The browser makes a P-256 key (fingerprint, face or PIN). The page shows its public key
   (x, y): the `GUARDIAN` value for `make create-agent` at 22.
2. **Held calls.** The page reads `ActionHeld` events, and shows what each held call would do in plain words
   ("open a 50 USDC channel to llama-3b.alice.queue.eth").
3. **Approve / reject / freeze / tighten.** The page asks the contract for the challenge (`passkeyChallenge`), the
   passkey signs it, and the page packs the result the way OpenZeppelin's `WebAuthn.verify` reads it.
4. **Who sends it.** A passkey signature is only half a transaction: someone has to pay the gas (~3 HBAR). A small
   **guardian relay** key on the server does that. It can send only those four calls, and only to accounts our
   factory made. It is a new key with a few HBAR, not the main relayer, so a leak of Vercel's settings costs little.

**Proving the passkey encoding before 22.** A real browser can't sign for a contract that isn't deployed. So the JS
that packs a passkey signature gets a fixture test: it packs an assertion made with a software P-256 key, shaped
like a browser's (Chrome's exact `clientDataJSON`, and a high-s signature the packing must lower), and a Foundry
test hands the result to the real `AgentAccount`: `tighten`, then `freeze`. Approve and reject go through the same
passkey check. That's the same way the PQ signer was proven at checkpoint 3.

**bob's ledger.** bob's HCS topic already holds every sale (revenue, cost, the receipts bought), every re-price and
every gas payment. The page reads it from the public mirror node and adds it up: revenue, work bought, gas, margin,
with a HashScan link on every line. That's the ledger Hedera's "Most Profitable Agent" prize asks for.

**Self-custody, said plainly** (`documents/frontend-design-notes.md`). The guardian page shows, in two lists, what
the agent can do alone (spend within its limits) and what it can't (go past them, unfreeze, change the passkey).
Headline: *your agent can't run off with your keys*.

**Copied, not shared.** Vercel builds only `frontend/`. So the few pieces the app needs from `agents/src` (ENS lookup,
receipt check, prices, the 402 checks) are copied into `frontend/lib/queue/`, each with a line naming its source.
The `agents` tests still cover the originals.

## 2. What was written

| File | What |
|---|---|
| `frontend/lib/queue/*` | addresses, ENS lookup, receipt check, prices, the request shape (copied from `agents/src`, each says from where) |
| `frontend/lib/directory.ts` | every service `QueueDirectory` has listed (live or delisted), each with its ENS records; cached 1 min |
| `frontend/lib/ledger.ts` | bob's HCS topic: sales, re-prices, gas paid back, added up; cached 1 min |
| `frontend/lib/demo/buyer.ts`, `limits.ts` | the demo's buyer (the four checks of `buyer/exact.ts`, one step at a time) and its limits |
| `frontend/lib/guardian.ts` | an account's passkey, policy, frozen flag and held calls (described in plain words) |
| `frontend/lib/passkey/pack.ts`, `browser.ts` | sign up a passkey, sign a challenge, pack it for `WebAuthn.verify` |
| `frontend/app/page.tsx`, `directory-table.tsx` | the directory: search, sort by price, show delisted |
| `frontend/app/demo/*`, `app/api/demo/route.ts` | the live demo; the route streams one JSON line per step |
| `frontend/app/guardian/*`, `app/api/guardian/route.ts` | the guardian page and bob's books; the route reads an account, gives a challenge, and relays |
| `frontend/scripts/writePasskeyFixture.mts`, `pack.test.mts` | the passkey fixture for Foundry, and the packing's own tests (`pnpm test`) |
| `contract/test/integration/PasskeyFixtureTest.t.sol` | the app's packed passkeys against the real `AgentAccount` |
| `agents/src/app/appWallets.ts` | makes the demo wallet and the guardian relay, prints their balances or the app's settings |
| `contract/Makefile` | `tunnel` (ngrok, `NGROK_DOMAIN`), `tunnel-quick` (the old Cloudflare one), `app-wallets`, `app-env`, `app` |
| `frontend/.env.example` | the app's settings |

**The look.** Your design system, `frontend/DESIGN.md` (values in `variables.css` and `tokens.json`): cream paper,
Inter only (400 and 500), a floating white pill nav, white cards rounded 50px, no shadows, a yellow footer band.
Green is the structural accent (the logo, finished steps, the "Running" dot), and coral is kept for the one service
action, paying for a call. As the brief says, colour isn't used for success or failure: those are words and ✓ / ✕,
and errors sit in a sandstone box. The receipt is a white card whose lines print in as each check passes.
`globals.css` loads `variables.css`, not `theme.css`: `theme.css` defines `--spacing-4: 4px` and friends inside
Tailwind's `@theme`, which would redefine Tailwind's own spacing classes (`mt-4` would become 4px, `mt-20` 20px).
The spacing tokens are still there as `var(--spacing-60)` and the rest.

**The relay's guard rails.** `POST /api/guardian` sends only `approve`, `reject`, `freeze` or `tighten`, only to an
account in the factory's `OperatorCreated` logs, and only after a dry run passes. So a bad signature costs nothing.

## 3. Tests

- `forge test`: **256 pass** (4 new in `PasskeyFixtureTest`), 5 fork tests skipped by default. The app's packing
  of a browser-shaped assertion is accepted by the real account (`tighten`, then `freeze`). The JS challenge equals
  `passkeyChallenge`. A packed signature works once. The un-lowered (high-s) form is refused.
- `cd frontend && pnpm test`: **6 pass**. The packed signature verifies, s always comes out low, and it refuses
  another challenge, a sign-up response, or a missing fingerprint/face/PIN check. It reads (x, y) from a browser key.
- `cd agents && npm test`: 82 pass, unchanged.
- `pnpm lint`, `tsc` and `pnpm build`: clean.
- **Checked by hand on the built app (local):** the directory lists all 3 services from the live contracts with
  their ENS records. bob's books match `make margin` exactly: 9 sales, earned 0.09, work 0.01799, gas paid back
  0.196205, kept −0.124195 USDC. The 14d note explains the minus: the one-time gas allowance. The live accounts
  show "arrives with the redeploy". A payment link opens on HashScan. `/api/demo` refuses until the demo wallet is
  set.

## 4. Your steps

Paste me what each prints. Run them from `contract/` unless stated.

**a. ngrok.** Sign up at ngrok.com (free), claim your free fixed domain in its dashboard, then:

```bash
brew install ngrok
ngrok config add-authtoken <your token>
make tunnel NGROK_DOMAIN=cross-unknown-saffron.ngrok-free.dev
make set-endpoint URL=https://cross-unknown-saffron.ngrok-free.dev/x402
```

Keep `make tunnel`, the facilitator, alice's provider, bob's swarm and Ollama running while the app is up.

**b. The app's two wallets.** The demo wallet gets HBAR for fees, then a USDC link, then 1 USDC (100 questions).
The guardian relay gets HBAR only.

```bash
make app-wallets                                   # makes both, prints their addresses
make fund-wallet WALLET=<demo address>
make wallet BUYER=demo                             # links USDC now that it has HBAR
make send-usdc TO=<demo address> AMOUNT=1000000
make fund-wallet WALLET=<guardian-relay address>
make app-wallets                                   # check: HBAR on both, 1 USDC on demo
```

**c. Try it locally.** `make app`, then open http://localhost:3000/demo and ask a question. Paste me what the
receipt shows.

**d. Vercel.** Push first (I commit only when you say). Then: import the GitHub repo on vercel.com, set the root
directory to `frontend`, and add the settings that `make app-env` prints (in your own terminal; they're secret, so
don't paste them to me). Deploy, and send me the URL.

## 5. Verified at the stop

- [x] The directory lists alice's and bob's services with their ENS records (local build).
- [x] The same, from the hosted URL (https://queue-ke6k.vercel.app).
- [ ] A visitor's question on `/demo` pays bob through ENS's ngrok endpoint; the receipt is checked; the payment and
      the HCS sale line have HashScan links.
- [ ] The limits hold: the 4th question in an hour is refused.
- [x] bob's ledger on `/guardian` matches `make margin` (local build).
- [x] The packing passes the Foundry fixture test against the real account.
- [ ] A passkey signs up in your browser and shows its (x, y).
- [ ] Approve / reject / freeze against live accounts: **at checkpoint 22**.

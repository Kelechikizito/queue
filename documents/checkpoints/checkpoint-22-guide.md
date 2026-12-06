# Checkpoint 22: fresh final deploy

Goes with [build-plan.md](../build-plan.md) Checkpoint 22. You run every deploy and every transaction from your own
keystore, in your own terminal. Claude writes the code below, updates the addresses everywhere, and records each
result in [deployments.md](../deployments.md). No contract code changes here. The audit (21) was skipped by your
call, so these contracts go out unaudited, and the README says so.

**Goal.** Everything from checkpoints 15, 16 and 17 goes live in one clean set of contracts, and the full demo runs
end to end on testnet: alice and bob sign up again with their linked-account consent (ENSIP-28), an outside buyer
pays bob, bob's policy holds a big spend until his human approves it with a passkey, and a dishonest provider,
mallory, is caught, slashed, delisted and unnamed. (carol stays what she has been since 14a: the outside buyer. The
cheat gets its own name, so carol can be the buyer mallory cheats.) After this, every link in the README and the video points at these contracts.

---

## 1. Understand first

**Why a full redeploy, not a patch.** The live `AgentAccount`s were made before spending policies and the passkey
guardian (15–16) existed, and the live `BondManager` can't slash (17). A contract's code can't change once deployed,
so alice and bob need new accounts from a new factory. Because of how the contracts point at each other, a new
factory means a new escrow, and a new escrow means a new directory:

```
QueueDirectory  ──▶  ChannelEscrow (pays only listed services)  ──▶  AgentFactory (+ BondManager it makes)
     new                       new                                         new
SlhDsaStepVerifier: kept (unchanged since 2b; it only checks signatures and holds no money)
QueueRegistrar on Sepolia: new (see next paragraph)
```

**Why the names need a new registrar.** `QueueRegistrar` refuses a label that already exists
(`OperatorExists`), and `alice` and `bob` exist. Their new accounts have new addresses, so their names must be made
again. Redeploying the registrar and pointing `queue.eth` at it (`make deploy-registrar` does both, as `queue.eth`'s
owner) starts the namespace fresh: the old `alice.queue.eth` stops resolving, and the Namer makes the new one with
every record from the start, ENSIP-28 included. That is the only clean way to get ENSIP-28 on, because its proof can
only be written when a name is registered (checkpoint 14c).

**ENSIP-28 in plain words.** ENSIP-28 lets a name list "the accounts it operates", and each account proves it agreed
to be listed. For `alice.queue.eth` the record says: *alice operates AgentAccount `0x…` on Hedera (chain 296)*, plus
a proof. The proof is alice's **consent**: a short typed message (EIP-712) naming her name, her account and an expiry
date, signed with her **quantum-safe key**. Anyone checking asks the account itself, through ERC-1271
(`isValidSignature`): "did you sign this?" Our account answers yes only if its SLH-DSA signature over that message
was already checked, in steps, on the step verifier (the same way every PQ signature is checked on Hedera).

**The one design problem, and its answer.** The account's address is computed from its registration file (CREATE2).
So the consent, which names the address, can't go inside the registration file: changing the file would change the
address. The answer is to keep it out of the file:

1. Compute the new address first (`make account-of`: free, no transaction).
2. Sign the consent for that address and check it in steps on Hedera (`make consent`). This works before the account
   exists: the step verifier records "this key signed this message", whoever owns the key.
3. Create the account. The Namer sees it, rebuilds the same consent message (the expiry is fixed: `queue.eth`'s own
   expiry, 2027-12-04, so the Namer needs nothing extra), asks the new account through ERC-1271, and writes the
   records only if the account says yes.

**The order matters for the passkey.** A passkey only works on the website where it was made (its domain). If you
make bob's passkey on `localhost`, the hosted guardian page can never use it. So the Vercel app (checkpoint 18,
step d) must be live **before** bob is created, and you sign up the passkey on the hosted URL. Its public key (x, y)
goes into bob's account at creation (`GUARDIAN=`), which bakes it into bob's address.

**Money left behind.** The old `BondManager` holds alice's and bob's 1 USDC bonds, and there's no way to withdraw a
bond (cut at 17). Those 2 USDC stay where they are. Whatever USDC the old bob account earned can be moved to the new
one with a PQ-signed transfer (optional, step g).

---

## 2. What was written

| File | What |
|---|---|
| `agents/src/ens/consent.ts` | ENSIP-28: the EIP-712 `Consent` digest (name, account on chain 296, expiry 2027-12-04, the day `queue.eth` expires), the two data records (`accounts[296]`, and `accounts[296][0x<account>]` = `abi.encode(expiresAt, signature)`), and the verification in the spec's order. The spec says `signature` must not be empty; we store the step verifier's `messageKey` for the checked SLH-DSA signature (32 bytes anyone can recompute), since the 7.9 KB signature would cost far too much Sepolia gas |
| `agents/src/operator/consent.ts`, `make consent AGENT=…` | signs the consent for the address the account **will** get (computed with the same `POLICY` and `GUARDIAN` as `create-agent`) and has the relayer check it in steps |
| `agents/src/namer/namer.ts` | at registration, asks the new account `isValidSignature(consent)`; yes → writes the two ENSIP-28 records with the name's others. No → names the operator anyway, without the link, and logs why |
| `agents/src/buyer/lookup.ts`, `exact.ts`, `main.ts` | the buyer checks ENSIP-28 for the payee, prints it, and **refuses to pay** a name that lists its accounts but not this payee |
| `frontend/lib/queue/consent.ts`, the directory | each agent's card says "The wallet confirms this name (ENSIP-28, a quantum-safe consent)" |
| `agents/registrations/mallory.json` (+ keys in `agents/.keys`) | the dishonest provider: `chat.mallory.queue.eth`, advertises `llama3.2:3b`, on port 4023 |
| `contract/Makefile` | `consent`; `buy-exact SERVICE_NAME=…` (default still `research.bob.queue.eth`) |

**Tests.**
- `contract/test/integration/ConsentFixtureTest.t.sol`: **6 pass**, with a real SLH-DSA consent from our JS code
  and the real step verifier, in this checkpoint's order. The account's address is computed, the consent is checked
  **before the account exists**, then the factory creates it and it answers ERC-1271 yes. The JS digest equals the
  one rebuilt in Solidity from ENSIP-28's published type hash and Sepolia domain separator. The JS `messageKey`
  equals the verifier's. Without the steps, or with one flipped byte, the account says no.
- `agents`: **91 pass** (9 new): the digest against the spec's constants; it binds name, account and expiry; the
  records' keys and values; the expiry and empty-signature rules; the buyer's three answers (none listed, another
  account, confirmed).
- `frontend`: tests and lint pass.

**Your decision, taken:** new HCS topics for alice's and bob's services; the old topics stay linked in the README as
history before the redeploy.

---

## 3. Your steps

Run from `contract/` unless stated. Paste me what each prints (never keys or `make app-env` output).

**a. Before anything.** Checkpoint 18's steps a, b and d are done: bob's ngrok domain, the demo and guardian-relay
wallets funded, and the app live on Vercel. The deployer has HBAR (about 60 for deploys and creates) and at least
3 USDC (three bonds) plus what you'll give bob. The relayer and the Namer have HBAR (`make fund-relayer`,
`make fund-namer-hedera`) and the Namer has Sepolia ETH (`make fund-namer-sepolia`).

**b. Hedera contracts, in this order.** After each one, paste me the address; I update `DIRECTORY`, `ESCROW` and
`FACTORY` before you run the next.

```bash
make deploy-directory
make deploy-escrow                       # after I've set DIRECTORY
make deploy-factory                      # after I've set ESCROW
make bond-manager                        # prints the new BondManager; I set BOND_MANAGER
make set-spot-checker                    # the relayer may now slash
```

**c. Sepolia: the new registrar.**

```bash
make deploy-registrar                    # deploys it and points queue.eth at it (sepolia-acc, as owner)
```

Paste me the address; I set `REGISTRAR`. The old names stop resolving from here.

**d. bob's passkey.** Open the hosted `/guardian` page, sign up a passkey (fingerprint, face or PIN), and paste me the
(x, y) it shows. That is bob's `GUARDIAN`. I put it in the Makefile so you can't mistype it.

**e. New receipt topics, first.** A service's topic id is in its registration file, and the account's address is
computed from that file. So topics come before step f:

```bash
make create-topic AGENT=alice SERVICE=llama-3b
make create-topic AGENT=bob SERVICE=research
make create-topic AGENT=mallory SERVICE=chat
```

Paste me the three ids; I put them in the registration files and the app (bob's ledger topic).

**f. alice, bob and mallory sign up.** Start the Namer in its own terminal first (`make namer`). For each agent:

```bash
make account-of AGENT=alice              # the address the account will get (free)
make consent AGENT=alice                 # sign the ENSIP-28 consent, checked in steps (relayer pays ~2.3 HBAR)
make approve-bond
make create-agent AGENT=alice
```

The same for `AGENT=bob GUARDIAN=<from d>` (the same GUARDIAN in `consent` and `create-agent`: it changes the
address) and for `AGENT=mallory`. Watch the Namer's log: each operator named, with "linked account confirmed by the
account itself (ENSIP-28)", and each service listed in the new directory.

**g. Start the services again.** Each in its own terminal: Ollama, `make provider AGENT=alice SERVICE=llama-3b`,
`make facilitator`, `make swarm`, `make tunnel NGROK_DOMAIN=…`. Then, once for bob's new account:
`make send-usdc TO=<bob's new account> AMOUNT=3000000` (3 USDC), and `make gas-allowance` (14d).

**h. Optional: move the old bob's USDC.** I'll add `make sweep FROM=old` if you want it: a PQ-signed transfer from
the old account to the new one.

---

## 4. The full demo (each line is a check)

1. **Names resolve.** `alice.queue.eth`, `bob.queue.eth`, `mallory.queue.eth` and their services, with ENSIP-28 linked
   accounts, ENSIP-31 payment preference and ERC-8004 registration, on the hosted directory.
2. **Outside buyer pays bob.** On the hosted `/demo`, ask a question: ENS lookup → 402 matches ENS → paid → answer →
   receipt checked. A HashScan link and a sale line on bob's topic.
3. **bob buys from alice through a channel** (the swarm does it for the question above): PQ vouchers, receipts to
   HCS, and the channel closes for what the receipts show (`make close-channel`): two SLH-DSA checks on HashScan.
4. **The policy holds a big spend.** bob opens a 5 USDC channel, above his 2 USDC cap:
   `make buy BUYER=bob BUYER_ACCOUNT=<bob> DEPOSIT=5000000`. The relayer reports it **held**. On the hosted
   `/guardian`, the held call reads "open a 5 USDC channel to llama-3b.alice.queue.eth". Approve it with the
   passkey: it runs. Then freeze bob from the same page, and see his next call refused.
5. **mallory cheats and is caught.** `ollama pull llama3.2:1b`, then `make provider-cheat AGENT=mallory SERVICE=chat`
   (answers with the 1b model, signs for 3b). carol buys: `make buy-exact SERVICE_NAME=chat.mallory.queue.eth`, then
   `make spot-check SLASH=1`: mallory's whole bond goes. The Namer delists her service and removes its name;
   the directory no longer shows it.
6. **bob's books.** `make margin` matches the guardian page's ledger.

---

## 5. Verified at the stop

- [ ] New `QueueDirectory`, `ChannelEscrow`, `AgentFactory` + `BondManager` on Hedera, new `QueueRegistrar` on
      Sepolia, every address and tx in `deployments.md`.
- [ ] alice, bob and mallory named, each with an ENSIP-28 linked account the account itself confirms.
- [ ] A visitor's question on the hosted `/demo` pays the new bob.
- [ ] A spend over bob's policy is held, then approved with the passkey on the hosted `/guardian`; freeze works.
- [ ] mallory caught, slashed, delisted and unnamed (closes checkpoint 17's last box).
- [ ] `make margin` matches the guardian page.
- [x] ENSIP-28 proven on real SLH-DSA before the deploy (`ConsentFixtureTest` 6 pass; agents 91 pass).
- [ ] `forge test`, `npm test` (agents) and `pnpm build` (frontend) pass with the new addresses.

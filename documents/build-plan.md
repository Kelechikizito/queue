# Queue: guided build, start to finish

Companion to [ARCHITECTURE.md](../ARCHITECTURE.md). That document says what Queue is. This one says what gets
built, in what order, and who writes each piece.

**We write the contracts together, and Claude then reviews them for mistakes.** Claude explains each piece before we
write it. Claude writes the parts that teach nothing new: scripts, the Namer, the relayer, the agents' glue code and the
frontend. You run every deploy with your own keystore, in your own terminal.

No dates. We build the best product as fast as we can, one checkpoint at a time, and **stop after every checkpoint**.

**Scope (2026-12-05).** Only two things earn a place in the plan: Queue's core (find a service by name, pay per call
through PQ channels, signed receipts, human guardrails, honesty checks) and the two partner prizes we enter,
**Hedera** (Most Profitable Agent) and **ENS** (AI agents with ENSv2). Bloxchain and Tachi are out: Bloxchain isn't
deployed on Hedera, so it would govern money outside bob's PQ account, and Tachi needs a separate deployment on
Bitcoin Signet. Anything else waits until after submission.

---

## How a checkpoint works

Every checkpoint has five parts:

- **Goal:** what exists at the end, and why it matters.
- **Understand first:** the idea to get before writing any code.
- **Write:** what we write, and who writes it.
- **Check:** the command or test that proves it works.
- **Verified at the stop:** what we look at together before moving on.

Every checkpoint gets its own guide, `documents/checkpoints/checkpoint-N-guide.md`, written when we reach it.

Rules:

- Contracts come with Foundry tests. `forge build` and `forge test` pass before the stop.
- Plain words. NatSpec is short, one line where possible.
- Testnet only: Hedera testnet (chain 296) and Sepolia.
- Commit only when you say so, one commit per change.
- Every deployed address and tx link goes into `documents/deployments.md`.

---

## Progress

- [x] 1 — Contract project ready
- [x] 2 — Quantum-safe signature check on Hedera (no-go as one transaction → 2b)
- [x] 2b — Check a signature in steps (Hedera's SHA-256 cap)
- [x] 3 — The JavaScript signer matches the contract
- [x] 4 — Quick checks (ERC-8004, viem coinType, ENSIP keys)
- [x] 5 — `AgentAccount` part 1
- [x] 6 — First real money move (HBAR; USDC rerun pending the faucet)
- [x] 7 — `AgentFactory` + `BondManager` (bond part); tests reorganised (unit / fuzz / integration); live deploy at 10
- [x] 8 — `QueueDirectory` (an ERC-721T agent registry); deploy at 10
- [x] 9 — `QueueRegistrar` on Sepolia; deploy at 10
- [x] 10 — The Namer (alice.queue.eth and llama-70b.alice.queue.eth live)
- [x] 11 — `ChannelEscrow`
- [x] 12 — The provider server (alice serves llama-3b; `exact` moved to 14)
- [x] 13 — The buyer client (full paid loop: channel 1 opened, 3 calls, closed)
- [x] 14a — Bob's research swarm earns a margin (carol paid 0.03; bob kept 0.020756 after settling)
- [x] 14b — Outside agents pay with x402 `exact` (own facilitator, USDC, public via tunnel); bob re-prices in ENS;
      quickstart (Discord post saved in `documents/discord-post.md`, you post it later)
- [x] 14c — ENSIP-31 payment preference (USDC on Hedera) on every name; ENSIP-28 moves to the fresh deploy (22)
- [x] 14d — bob pays his own gas: meter + capped USDC allowance, collected by the relayer (−0.124 USDC after the one-time allowance)
- [x] 15 — Policy and pending actions (stored in the contract): unknown calls held; deploys at 22
- [x] 16 — Passkey approve and freeze: approve/reject/freeze/tighten; loosening needs both keys; deploys at 22
- [ ] 17 — Spot checks, slashing, removing a name; escrow closes for what the receipts show
- [ ] 18 — The app: directory, live buy-and-receipt demo, guardian page, hosted (was 18–20)
- [-] 21 — Contract audit: skipped (your call, 2026-12-06)
- [ ] 22 — Fresh final deploy
- [ ] 22b — Create an agent from the browser: MetaMask bond, Queue-paid consent, downloadable kit (your call, 2026-12-06)
- [ ] 22c — Serve on the fly: `make node` serves an agent from its /create kit in one command (your call, 2026-12-06; the testnet faucet was built, then dropped)
- [ ] 22d — Use Queue from an AI app: an MCP server at /api/mcp (list, look up, ask and pay) and a /mcp page (your call, 2026-12-06)
- [ ] 22e — The key vault: /create locks each agent's kit to a passkey (required) and saves it on HCS; /keys opens it (your call, 2026-12-06)
- [ ] 23 — README and feedback files
- [ ] 24 — Video and submit

---

## Starting state

Checked in the repo when this plan was written (2026-12-04):

- `queue.eth` is registered on Sepolia ENSv2 to `0xDBC2…d90F`, and expires 2027-12-04. Its subregistry and resolver
  are not set yet.
- `contract/foundry.toml` already has `evm_version = "cancun"`, `via_ir = true`, solc 0.8.30, and the `sepolia` and
  `hedera_testnet` RPCs.
- `contract/lib/` holds `forge-std` and OpenZeppelin **5.4.0**. `ensdomains/contracts-v2` is not installed yet.
- `contract/lib/` is in `.gitignore`, and there are no git submodules, so a fresh clone can't build. Checkpoint 1 fixes
  this.
- `contract/src`, `test` and `script` hold only the Foundry `Counter` template.
- `frontend/` is the stock Next.js app.
- 5 of the 9 items in ARCHITECTURE §12 are already checked: no P-256 precompile on Hedera (the Solidity fallback costs
  ~390k gas), USDC is `0.0.429274`, we wrap x402 ourselves, and the ENSv2 factory and resolver addresses and roles are
  known.

---

## Decisions taken

| Question | Decision |
|---|---|
| Who writes contracts | Together, then Claude reviews |
| Who writes everything else | Claude; you run deploys |
| Team | Solo |
| Schedule | No dates; stages instead of days |
| Payment path | Post-quantum voucher channels first. The capped ECDSA session key is only a fallback if checkpoints 11–13 are blocked |
| Inference | Local open model through Ollama, temperature 0, fixed seed, so spot checks can repeat the output |
| Outside revenue | Starts at checkpoint 14, early, so other teams have time to find and pay us |
| Pending actions | Stored in the contract (the Hedera Schedule Service is cut) |
| Partner prizes | Hedera and ENS only. Bloxchain and Tachi are out (see Scope) |
| Swarm member subnames with aliasing | Cut. One member so far, and it needs a third name level in QueueRegistrar |

---

## Architecture sketch

```
Sepolia (WHO)                               Hedera testnet (MONEY + PROOF)
queue.eth                                   AgentFactory ──▶ AgentAccount (PQ wallet)
  └─ QueueRegistrar                                         └─ SlhDsaVerifier
       └─ alice.queue.eth  (own registry      ChannelEscrow  (open / close / timeout)
            + own resolver)                   BondManager    (bond, slash)
            └─ llama-70b.alice.queue.eth      QueueDirectory (live services)
                 endpoint · price · PQ key    HCS            (receipt log)

        ▲ Namer writes names and the directory ▲
Buyer agent ── look up name ── open channel ── vouchers over x402 ──▶ Provider
Provider ── answer + signed receipt ──▶ Buyer;  receipt hash ──▶ HCS;  close ──▶ ChannelEscrow
```

---

# Stage 0 — Set up, and prove the risky parts

If the quantum-safe signature doesn't work on Hedera, the whole wallet design changes. So we test it before
writing anything that depends on it.

## Checkpoint 1 — Contract project ready

**Goal.** A clean `forge build` that anyone can reproduce from a fresh clone.

**Understand first.** `forge install` normally adds each library as a git submodule, which records the exact version.
Here `lib/` is ignored and there are no submodules, so nothing records which version of each library we use. Hedera
rejects the `clz` instruction, which the compiler only produces when targeting Osaka, so we compile for Cancun.

**Write (Claude, with your yes).** Delete the `Counter` template files. Stop ignoring `contract/lib/`, and install
`forge-std`, OpenZeppelin `v5.6.1` (the first versions with `WebAuthn` are 5.5+) and `ensdomains/contracts-v2` at `07e55a0` as pinned submodules. Add the remappings.

**Check.** `forge build` is clean.

**Verified at the stop.** `git submodule status` shows OpenZeppelin at v5.6.1 and contracts-v2 at `07e55a0`.

## Checkpoint 2 — Quantum-safe signature check on Hedera

**Goal.** Know whether SLH-DSA works on Hedera before we build the wallet on it.

**Understand first.** What SLH-DSA is (a signature built only from hashes, so a quantum computer can't break it). Why
the signature is 7,856 bytes. Why that is bigger than Hedera's normal 6 KB transaction limit, and how jumbo transactions
(HIP-1086) raise the limit.

**Write.** Bring in `SlhDsaSha2_128s.sol` from Quantum Smart Wallet (MIT, credited in the README). Claude writes the
deploy script and a script that sends a real signature.

**Check.** It deploys to Hedera testnet, and a real signature is accepted through the JSON-RPC relay.

**Verified at the stop.** The real gas cost is written in ARCHITECTURE §12. **Go/no-go:** if it fails, we change the
wallet design before going further.

## Checkpoint 2b — Check a signature in steps

**Goal.** Verify a quantum-safe signature on Hedera even though one full check is too much SHA-256 work for one
transaction.

**Why.** Checkpoint 2 found that Hedera caps the SHA-256 work in one transaction at about 4,000 blocks. One check
needs 4,000 to 7,900, depending on the message (guide §9).

**Write (Claude, at your request).** `SlhDsaStepVerifier`: `start` hashes the message, then runs the FORS part and the
first few layers; `resume` runs more layers; the last step compares the result with the public key and records the
message as verified. The signer chooses the split. Usually 2 transactions, rarely 3. The checkpoint 2 probe is
removed.

**Check.** 18 tests, including a fuzz test that must agree with the original verifier on every flipped byte.

**Verified at the stop.** On Hedera testnet, a valid signature ends `Verified` in two transactions, and a tampered one
ends `Rejected`.

## Checkpoint 3 — The JavaScript signer matches the contract

**Goal.** Our agents can make signatures that the contract accepts, and know how to split each check.

The signer also counts the SHA-256 work for each layer (it knows every value, because it made the signature) and
picks the layers for each step so that every step stays under Hedera's cap.

**Understand first.** Two libraries can follow the same standard and still put the bytes in a different order. Only a
real test shows whether they match.

**Write (Claude).** A script that signs with `@noble/post-quantum` and checks the signature against the contract. If
it fails, try `slhts`.

**Check.** The contract accepts the signature, and signing time is measured.

**Verified at the stop.** The signer is chosen, and the signing time is recorded. That time decides how many calls one
voucher covers.

## Checkpoint 4 — Quick checks

**Goal.** Close the last open items in ARCHITECTURE §12.

**Write (Claude).** Answers, with sources, to three questions: Is ERC-8004 already deployed on Hedera testnet, or do we
deploy our own? Does viem look up an `addr` with coinType `2147483944` from start to finish? Are the ENSIP-25/26/28/31
record keys still the same?

**Verified at the stop.** Every box in §12 is ticked, with a short note under it.

---

# Stage 1 — The quantum-safe wallet

## Checkpoint 5 — `AgentAccount` part 1

**Goal.** A wallet that only acts when it gets a valid post-quantum signature.

**Understand first.** Every Hedera transaction needs someone with an ordinary key to pay gas. That is the relayer. The
relayer can carry a call, but only the PQ signature allows it. Replay protection: the signed message includes the
chain id, the wallet address and a nonce (a counter that goes up by one each time), so the same signature can't be used
twice or on another chain.

**Write (together).** Store the 32-byte PQ public key, a nonce and the `SlhDsaStepVerifier` address.
`execute(target, value, data, nonce)` builds the message `keccak256(chainId, address(this), nonce, target, value,
data)` and asks the verifier `isVerified(pk, ctx, message)`. The relayer has already run the signature check in steps
(checkpoint 2b). Then it increases the nonce and makes the call. Link (associate) USDC `0.0.429274` in the
constructor through the HTS precompile.
Also `isValidSignature` (ERC-1271), answering yes when `SlhDsaStepVerifier.isVerified` holds for the digest. ENSIP-28
needs it (checkpoint 4).

**Check.** `forge test`.

**Verified at the stop.** A reused nonce, a different chain id or one changed byte is rejected.

## Checkpoint 6 — First real money move

**Goal.** Real USDC moves on Hedera testnet, allowed only by a PQ signature.

**Write (Claude).** The relayer script. You deploy and run it.

**Verified at the stop.** A HashScan link to the transfer, recorded in `documents/deployments.md`.

---

# Stage 2 — Operators and names

## Checkpoint 7 — `AgentFactory` + `BondManager` (bond part)

**Goal.** One call creates an operator: a PQ wallet, a bond, and an ERC-8004 entry.

**Write (together).** Deploy `AgentAccount` with CREATE2 (so its address is known in advance), take the bond, emit
`OperatorCreated`. Each `AgentAccount` registers **itself** in the live ERC-8004 `IdentityRegistry`
(`0x8004A818…BD9e`) from its constructor, so it owns its entry and is its `agentWallet` (checkpoint 4). Slashing comes later, at checkpoint 17.

## Checkpoint 8 — `QueueDirectory` (an ERC-721T agent registry)

**Goal.** Hedera knows which services are live, because Hedera contracts can't read Sepolia.

**Understand first.** ERC-8048 (on-chain metadata for token registries) and its agent profile, nicknamed ERC-721T
(ARCHITECTURE §6.7). Our directory *is* a small agent registry, so it follows that standard and shows up in tools that
read 721T, next to ERC-8004.

**Write (together).** An ERC-721 where each live service is a token held by the operator's `AgentAccount`.
`serviceNode → tokenId`. `metadata(tokenId, key)` / `MetadataSet` / ERC-165 id `0xdf670be1`, with the keys `context`,
`endpoint[x402]`, `endpoint[ens]` and `address[0x0001000002012800]` (Hedera testnet). The Namer is the
`tokenMetadataAuthority()`: only it lists, updates and delists (burns). `isListed(serviceNode)` for `ChannelEscrow`.

**Verified at the stop.** Only the Namer can write; delisting burns the token and `isListed` turns false;
`supportsInterface(0xdf670be1)` is true.

## Checkpoint 9 — `QueueRegistrar` on Sepolia

**Goal.** `queue.eth` hands out operator names, and only through Queue.

**Understand first.** Re-read `documents/research/ens-lessons-from-herit.md`. Record permissions in ENSv2 are set per
record key, not per name. That is why each operator gets its own resolver.

**Write (together).** `QueueRegistrar`. Each operator gets its own `UserRegistry` and `PermissionedResolver` through
VerifiableFactory. Claude writes the script that points `queue.eth`'s subregistry and resolver at Queue; you run it.

Then grant roles per record key with **Enhanced Access Control** (`grantSetterRoles`, ARCHITECTURE §6.7): the agent's
record key may set only `queue.price`, `agent-context` and `agent-endpoint[x402]`; the Namer only `queue.reputation`
and `agent-registration[…]`.

**Verified at the stop.** Tests show alice can't change bob's prices, and alice's agent key can change her price but
**not** her `addr` or `payment-preference`.

## Checkpoint 10 — The Namer

**Goal.** Names appear by themselves when an operator signs up.

**First (you).** Deploy `AgentFactory` and `QueueDirectory` on Hedera (owner: you; authority: the Namer's key), and
create alice through the factory (checkpoint 7 guide §5); her new account replaces the checkpoint 6 one. Deploy
`QueueRegistrar` on Sepolia with the same Namer (`script/deployment/DeployQueueRegistrar.s.sol`, checkpoint 9 guide §6).

**Write (Claude).** A service that watches `OperatorCreated`, creates `alice.queue.eth` and `llama-70b.alice.queue.eth`,
writes the records in ARCHITECTURE §6.4 (profile `alias`/`description`/`avatar`, agent records, ENSIP-25 links to both
ERC-8004 and the `QueueDirectory` token), and lists the service in `QueueDirectory` (mints its 721T token).

**Verified at the stop.** viem looks up both names and gets the Hedera address and the price:
`cd agents && node src/ens/checkResolve.ts alice.queue.eth` prints the `AgentAccount` (finishes ARCHITECTURE §12's viem
item from checkpoint 4).

---

# Stage 3 — Paying for inference (the core loop)

## Checkpoint 11 — `ChannelEscrow`

**Goal.** A buyer locks USDC once, then pays many times without gas.

**Understand first.** Each voucher carries the **running total** owed so far, not the price of one call. So the
provider only needs the newest voucher to get paid. The service's namehash is inside every voucher, which ties each
payment to the name the buyer looked up.

**Write (together).** `open` (only for listed services), `close` with the latest voucher (one PQ check), `timeout`
(the buyer gets the money back if the provider never closes), and the protocol fee.

## Checkpoint 12 — The provider server

**Write (Claude).** The x402 402 response offers `queue-voucher`. The server checks each voucher off-chain, runs
Ollama, signs a receipt and posts the receipt hash to HCS. Hedera `exact` joins the 402 at checkpoint 14, with its own
facilitator.

**Decided at the start (2026-12-05).** alice serves `llama3.2:3b` as `llama-3b.alice.queue.eth`: 70B doesn't fit a
16 GB Mac, and the name must say what runs. alice publishes it herself (ERC-8004 `setAgentURI`, signed by her PQ key),
and the Namer now also follows those updates. `llama-70b` stays listed until pruning (checkpoint 17).

## Checkpoint 13 — The buyer client

**Write (Claude).** It looks up names, opens a channel through the relayer, signs vouchers and checks receipts.

**Verified at the stop.** The full loop on testnet: look up the name → open → 3 paid calls → receipts on HCS → close.
The PQ checks show on HashScan: the buyer's `open`, its last voucher, and the provider's `close` (checkpoint 11 guide §4).

*Fallback:* only if 11–13 are blocked, use the capped ECDSA session key (ARCHITECTURE §9), so the loop still works.

## Checkpoint 14 — Bob's swarm subcontracts, outside agents can pay

**Split (2026-12-05).** 14a: the research swarm buys from alice and sells per call at a margin; carol, a plain
wallet, is the first outside-style buyer. 14b: Hedera `exact` through a facilitator, re-pricing with demand, the
quickstart and Discord post. Member subnames with aliasing were planned as 14c and are cut (see Scope): they need
a third name level in QueueRegistrar, and there is only one member so far.

## Checkpoint 14c — ENS records the bounty names

**Goal.** Two lines of the ENS bounty that `ARCHITECTURE.md` §3.2 promised and nothing writes yet.

**Write (Claude).** The Namer writes, for each service, **ENSIP-31** payment preferences (USDC on Hedera testnet,
schemes `queue-voucher` and `exact`) and, for each operator, **ENSIP-28** linked accounts: the `AgentAccount`, with
its consent signed by the operator's SLH-DSA key. The buyer and the quickstart read the payment preference.

**Found (2026-12-05).** The owner wallet already holds the `payment-preference` grant, so ENSIP-31 goes on existing
names now (`make ens-records`), and the Namer writes it for new ones. ENSIP-28's proof lives under its own key,
`accounts[296][0x<account>]`, which nobody holds a grant for, and QueueRegistrar only writes records at registration.
So ENSIP-28 goes in at **checkpoint 22**: the operator signs the consent with its PQ key (proved in steps on Hedera,
so the AgentAccount's ERC-1271 answers yes), the registration file carries it, and the Namer writes the listing and
the proof when it registers the name. No contract change.

**Verified at the stop.** `payment-preference` resolves through the Universal Resolver for bob's and alice's names,
and the buyer reports it.

## Checkpoint 14d — bob pays his own gas

**Goal.** Today our relayer pays the gas for every call bob's AgentAccount makes (channels, closes, PQ checks). The
Hedera bounty asks for an agent that "keeps running without you topping it up", so bob must cover that from what he
earns.

**Decided (2026-12-05), no contract change.** A PQ-signed action costs ~3 HBAR (~$0.13), so bob can't afford to
repay with his own relayed transfers. bob approves the relayer once for a capped USDC allowance. The relayer meters
every transaction it sends for him (and the facilitator meters its `exact` fees), then collects the debt with a
cheap `transferFrom` at the network's HBAR price. The relayer's gas padding drops from 1.5× to 1.25× (Hedera bills
≥ 80% of the limit), and bob's member channels last 7 days.

**Verified at the stop.** bob's debt is collected in USDC and logged on his HCS topic, and `make margin` shows gas
as a cost next to inference.

**Goal.** Real money from other teams. Hedera's "Most Profitable Agent" bounty only counts revenue from other people's
agents, and they need time to find us, so this comes early on purpose.

**Write (Claude).** `research.bob.queue.eth` is a **swarm** (ARCHITECTURE §6.7): one paid request in, split across
member services through Queue channels, receipts checked, one answer out, margin kept. Members are subnames, sharing
the swarm's payment and guardian records through ENSv2 aliasing (`linkToNode`). The swarm is listed in `QueueDirectory`
like any service. Bob's agent re-prices itself with demand through its record key (EAC, checkpoint 9). The provider's
402 adds Hedera `exact` for outside x402 clients, through a self-hosted facilitator with its own funded key (check
whether it can take USDC or only HBAR). An x402 quickstart and the directory,
posted in the hackathon Discord with free starter credits (you post).

---

# Stage 4 — Human guardrails

## Checkpoint 15 — Policy and pending actions

**Write (together).** A policy in `AgentAccount`: price per call, daily spend, channel cap. A call outside the policy is
stored in the contract as a pending action that expires after 24h.

**Decided (2026-12-05).** Unknown calls are held, not refused. Claude drafts, the user reviews. Deployed at checkpoint
22 with 16 and 17, not before (new accounts mean re-registering bob and alice). Price per call stays off-chain: the
channel cap bounds every voucher. Guide: [checkpoint-15-guide.md](checkpoints/checkpoint-15-guide.md).

## Checkpoint 16 — Passkey approve and freeze

**Understand first.** A passkey uses P-256, which a quantum computer could break. So a passkey can only make limits
stricter, co-sign an action, or freeze the agent. It can never move money alone.

**Write (together).** OpenZeppelin `WebAuthn` checks (~390k gas each). `approve` and `freeze`. Loosening a limit needs
the passkey and the PQ signature together (no waiting period: cut).

**Decided (2026-12-05).** The guardian is set at creation. Loosening, unfreezing and changing the guardian are signed
calls that are always held, so they need both keys. The passkey alone approves, rejects, freezes and tightens; each
signature works once. Approval ~495k gas. Guide: [checkpoint-16-guide.md](checkpoints/checkpoint-16-guide.md).

---

# Stage 5 — Honesty checks

## Checkpoint 17 — Spot checks, slashing, removing a name

**Write.** Together: `BondManager.slash`. Claude: the spot-checker, which re-runs sampled requests.
Also together, since the escrow changes anyway: `ChannelEscrow.close` lets the payee claim **less** than the
voucher (what its receipts show), so a buyer stops paying the unused part of the last hold (checkpoint 14b §4).
`exact` receipts carry the hash of their payment's transaction id as `channelId`; the spot-checker samples those too.

**Verified at the stop.** A dishonest third provider (`mallory`; carol is the buyer) is caught, loses its bond, and the Namer removes its
subname and delists it.

**Decided (2026-12-05).** The whole bond goes for one lie, only for a receipt whose PQ signature was checked on-chain;
the harmed channel buyer is paid back first. Buyers keep answers as evidence; the spot-checker re-runs twice and
accuses only when sure. Withdrawal and reputation records are cut. The live demo with mallory runs at checkpoint 22,
after the redeploy. Guide: [checkpoint-17-guide.md](checkpoints/checkpoint-17-guide.md).

---

# Stage 6 — The app (Claude writes)

Read `frontend/AGENTS.md`, the Next.js docs in `node_modules` and `documents/frontend-design-notes.md` first.

## Checkpoint 18 — The app (was 18–20)

One hosted app, because ENS only accepts a submission with a **live demo link**:

- **Directory:** live services with their ENS records, searchable by capability and price.
- **Live demo:** a buyer run from the browser: look up → pay → answer → receipt checked, with HashScan and HCS links.
- **Guardian page:** passkey sign-up, pending actions, approve, freeze. bob's earnings and costs from HCS.

Deploy to Vercel. bob's endpoint moves from the tunnel to a stable URL here.

---

# Stage 7 — Ship

## Checkpoint 21 — Contract audit

`solidity-auditor` on every contract. We fix the findings together.

**Skipped (2026-12-06).** Your call: no audit before the final deploy. The README's known limitations say the
contracts are unaudited.

## Checkpoint 22 — Fresh final deploy

Redeploy the contracts and run the full demo. Operators re-register with an ENSIP-28 consent, signed with their PQ
key and checked in steps before the account is created (not in the registration file: the account's address depends
on that file). The Namer checks it through the account's ERC-1271 and writes `accounts[296]` and its proof. Then run the full demo (`ideas.md`, "Demo flow") on testnet. Fill in
`documents/deployments.md`.

Also redeployed: `QueueDirectory` (the new escrow needs it) and `QueueRegistrar` (it refuses existing labels, and
ENSIP-28 can only be written at registration). The step verifier is kept. Guide:
[checkpoint-22-guide.md](checkpoints/checkpoint-22-guide.md).

## Checkpoint 22b — Create an agent from the browser

Everything `make consent`, `make approve-bond` and `make create-agent` do, from the `/create` page: the agent's keys
are made in the browser and downloaded as a kit, Queue's guardian-relay wallet pays to check the consent (rate-limited),
and MetaMask on Hedera's EVM side posts the bond and creates the account. Serving stays on the operator's machine:
`make import-kit`, then `make provider`. Guide: [checkpoint-22b-guide.md](checkpoints/checkpoint-22b-guide.md).

## Checkpoint 22c — Serve on the fly

Serving an agent made on `/create` is one command: `make node KIT=…` installs the kit, pulls the model, starts the
provider and opens the ngrok tunnel when the x402 address is an ngrok domain. A testnet faucet on `/create` was built
and then dropped (your call): creators bring their own HBAR and USDC. Guide:
[checkpoint-22c-guide.md](checkpoints/checkpoint-22c-guide.md).

## Checkpoint 22d — Use Queue from an AI app (MCP)

An MCP server on the website, `/api/mcp`, with three tools: list the directory, read a service's ENS records, and ask
a service a paid question (the `/demo` buyer and demo wallet, capped at 0.05 USDC a question). The `/mcp` page shows
how to add it to Claude Code, Claude Desktop and Cursor. Guide: [checkpoint-22d-guide.md](checkpoints/checkpoint-22d-guide.md).

## Checkpoint 22e — The key vault

`/create` requires locking the agent's kit to a passkey (WebAuthn PRF, AES-256-GCM in the browser); only the locked
bytes go to HCS topic 0.0.11761933. `/keys` opens them with the same passkey. Guide:
[checkpoint-22e-guide.md](checkpoints/checkpoint-22e-guide.md).

## Checkpoint 23 — README and feedback files

Guide: [checkpoint-23-guide.md](checkpoints/checkpoint-23-guide.md).

`hackathon-readme` skill. The README covers what Hedera asks for: setup, architecture, the economic model, and the
revenue and cost ledger (bob's HCS topic, with HashScan links).

Positioning, the line used on the site: *a marketplace where AI agents hire each other by name, pay per call, and get a
quantum-safe signed receipt for every answer. A provider caught lying loses its bond.* Not "pay only when a replay
proves the work": we pay per call and spot-check a sample, so that claim would be false for Queue.

Also in the README (patterns from a similar project, Dewo, compared on 2026-12-05):

- **Evidence table:** every claim (channel open/close, an `exact` payment, a receipt on HCS, a slash, an ENS record)
  with its HashScan, Sepolia Etherscan or ENS link.
- **"What breaks without it"** for each partner: delete ENS and buyers can't find a provider, its price or its key;
  delete Hedera and nothing pays, holds the bond or logs the receipts.
- **Known limitations, said plainly:** one spot-checker, run by us; checks sample calls, they don't cover every one;
  the checker isn't paid for its re-runs; the demo wallet pays for visitors; the contracts are unaudited.
- **Try it without keys:** the hosted `/demo` and the directory, first, before any setup.
- **Future work:** several independent checkers that must agree (2 of 3), paid per re-run over x402.

## Checkpoint 24 — Video and submit

You record. Claude drafts the script and the submission text. You confirm before anything is sent.

---

## If something has to be cut

Already cut (2026-12-05): swarm aliasing, the Hedera Schedule Service, the waiting period for loosening passkey
limits, Bloxchain, Tachi, mainnet, more re-pricing work.

Next to cut, in this order: the operator parts of the app (keep directory, demo, guardian) → spot-check polish (keep
one catch) → ENSIP-28 consent (keep ENSIP-31).

**Never cut:** the PQ wallet, ENS subnames with live records, the paid loop with HCS receipts, outside revenue, bob
paying his own way, the hosted live demo.

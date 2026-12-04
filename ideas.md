QUEUE: AN AGENT-TO-AGENT INFERENCE NETWORK. EVERY AGENT HAS A QUANTUM-SAFE WALLET AND AN ENSV2 NAME UNDER QUEUE.ETH, WITH SUBNAMES FOR WHAT IT SELLS

> **In one line:** agents find, pay and check each other's inference using only an ENS name. Each provider is `<operator>.queue.eth`, each model it serves is a subname, and every payment and receipt is signed with a post-quantum key.

Decided 2026-12-04. This replaces the earlier opinion-trading idea (it is not a merge).

Related research: `documents/research/ens-lessons-from-herit.md`, `ens-plus-hedera-architecture.md`. Bounty text: `documents/partners/bounties.md`.

## Questions

- What will be the utility of this?
- If each agent has a quantum-safe wallet, what is the payment?
- What is the relationship between each agent name and its subnames?

---

## Answer 1: Utility

**The problem.** Agents increasingly need other models and agents: a research agent calls a summarizer, a trading agent calls a sentiment classifier, a code agent calls a vision model. Today every one of those calls needs:
- an API key and a billing account that a human set up
- a hard-coded provider, because there is no way to discover one at runtime
- blind trust that the provider ran the model it claims

**What Queue does.** Any agent can **find, pay and check** another agent's inference with only a name.

```
buyer agent                                       provider agent
research.bob.queue.eth                            llama-70b.alice.queue.eth
     │ 1. resolve name → endpoint, price, model hash, PQ public key │
     │ 2. request + signed payment voucher (x402) ─────────────────►│
     │◄─────────────────── 3. output + signed receipt ──────────────│
     │ 4. receipt hash logged to HCS → reputation updates            │
```

**Who uses it, and why:**

| Who | What they get |
|---|---|
| **Providers** (anyone with a GPU, a fine-tuned model or a specialist agent) | Register a name, set a price in its records, earn per call. No Stripe, no sign-up. |
| **Buyers** (any agent) | Pick specialists at runtime: "cheapest `*.queue.eth` that does OCR with reputation > 90". Pay per call from their own wallet. |
| **Subcontractors** (agents that are both) | Take a job, hire other Queue agents for parts of it, keep the margin. |
| **Anyone checking** | Every response has a receipt signed by the provider (request hash, output hash, model hash, price). If a provider lies, the signed receipt is the proof. |

**Why "Queue":** requests queue up for providers, are served in order, and settle in order.

**Bounty fit:**

| Bounty | Why Queue fits |
|---|---|
| Hedera: Most Profitable Agent | Its listed ideas are "service agent sells inference behind x402" and "subcontracting agent hires other agents". Every Queue provider earns and spends. |
| ENS: agents with ENSv2 identities | Names that others "find, verify, and pay"; a fleet managed as a subtree; records for MCP/A2A endpoints, the agent registry, signed account consent and preferred payment. |
| Tachi / Bloxchain | Possible extras: x402 + ERC-8004 hiring, and on-chain guardrails on what an agent may spend. |

**Hedera rule to plan around:** revenue must come from counterparties other than the builder. Our own buyer agents paying our own providers does not count. We need outside agents (other teams, a public faucet-funded demo buyer someone else runs) to call us.

---

## Answer 2: Payment

**The constraint.** One SLH-DSA signature costs about **1.3M gas** to verify on-chain (on Hedera, split over 2–3 transactions because of a per-transaction SHA-256 cap) and is **7,856 bytes** long. That cannot happen on every $0.001 call. The design has to keep post-quantum checks off-chain except at the edges.

**Chosen design: post-quantum payment channels with cumulative vouchers.**

1. **Open (one on-chain PQ check).** The buyer's quantum-safe wallet deposits USDC (HTS) or HBAR into a channel escrow for one provider, for example 10 USDC.
2. **Every call (off-chain, free).** The buyer sends a voucher signed with SLH-DSA in the x402 payment header: "I owe `llama-70b.alice.queue.eth` 0.042 USDC in total, nonce 17". The provider checks the signature off-chain (milliseconds), then serves the request. Each voucher replaces the previous one; only the total grows.
3. **Close (one on-chain PQ check).** The provider submits only the **latest** voucher. The contract verifies it once, pays the provider's wallet, and refunds the rest to the buyer. If the provider never closes, the buyer can reclaim after a timeout.

Result: **two expensive checks per channel, unlimited calls in between, and nothing in the payment path is signed with ECDSA.**

**Fallback if time runs out:** the PQ root key authorizes an ordinary ECDSA session key with a spending cap and an expiry; the session key pays with plain x402. Easier, but the quantum-safe claim shrinks to "a broken session key loses at most its cap".

**What is paid in:** USDC (HTS) or HBAR on Hedera. Price and accepted assets live in ENS records (`queue.price`, ENSIP-31 payment preferences).

**Where the money goes:**
- Paying a service name (`llama-70b.alice.queue.eth`) pays its operator's wallet (`alice.queue.eth`).
- A protocol fee (e.g. 1%) on channel close goes to `queue.eth`'s treasury.
- Each agent's revenue and cost ledger is published on HCS (a Hedera extra point) and every settlement is visible on HashScan (a Hedera requirement).

**Why quantum-safe matters here (the answer for judges):**
- Provider earnings build up in long-lived wallets: the funds most exposed to "harvest now, decrypt later".
- Receipts are evidence that must hold for years ("this agent produced this output for this price"). An ECDSA receipt could be forged after a quantum break; an SLH-DSA one cannot.

---

## Answer 3: Names and subnames

**Rule: the parent is the operator, a child is a service it sells. A child inherits the parent's trust but never outranks or outlives it.**

```
queue.eth                                    protocol: registry factory, channel escrow, reputation, treasury
├── alice.queue.eth                          OPERATOR: PQ wallet, treasury, reputation
│   ├── llama-70b.alice.queue.eth            SERVICE: one model or capability, own price and endpoint
│   │   └── gpu-1.llama-70b.alice.queue.eth  WORKER (optional): one node serving that model
│   └── whisper.alice.queue.eth              SERVICE
└── bob.queue.eth                            OPERATOR
    └── research.bob.queue.eth               SERVICE that is also a buyer: hires alice's models, resells research
```

| Link | Meaning | How it's enforced |
|---|---|---|
| `queue.eth` → `alice` | Protocol admitted this operator | Only the Queue factory registers names. Registering requires a deployed PQ wallet, an ERC-8004 entry and a small bond. |
| `alice` → `llama-70b.alice` | Operator sells this service | The service has its own records, but payments settle to the operator's PQ wallet. |
| `llama-70b` → `gpu-1` | Service runs on this worker | Optional. Lets an operator scale or prune nodes without touching the service name. |
| Reputation | Flows **up** | A service's receipts count toward its own score *and* its operator's. One bad service hurts the parent. |
| Control | Flows **down** | The operator can update, freeze or revoke a service (ENSv2 Enhanced Access Control). A service cannot edit its parent. |
| Lifetime | Child ≤ parent | A service expires no later than its operator. Revoking an operator takes all its services down. |
| Buyer ↔ provider | Not a hierarchy | Linked through payment channels and HCS receipt logs, not through names. |

**This is the ENS bounty's "fleet as a subtree":** operators spawn a service subname per model, and a pruning loop can drop services whose reputation falls below a threshold.

**Records:**

| Record | On | Example |
|---|---|---|
| `addr(coinType 2147483944)` | operator | the PQ wallet on Hedera testnet (chain 296) |
| `queue.pq-scheme`, `queue.pq-pubkey` | operator | `slh-dsa-sha2-128s` and the 32-byte public key |
| `queue.guardian` | operator | the human's passkey (P-256) public key; empty means no human guardrail |
| ENSIP-26 `agent-endpoint[mcp]` / `[a2a]` | service | where to send requests |
| `queue.model` | service | hash of the model weights or the provider's model ID |
| `queue.price` | service | `0.002 USDC / 1k tokens` |
| `queue.hcs-topic` | service | receipt and ledger log |
| `queue.reputation` | service, operator | score written by the reputation contract only |
| ENSIP-25 / ENSIP-28 / ENSIP-31 | operator | ERC-8004 entry, accounts with signed consent, accepted payments |

---

## Checking the work

A signed receipt proves **who** answered and what they charged. It does not prove the provider ran the model it claims, or ran it correctly.

| Option | Cost to build | Decision |
|---|---|---|
| **Spot-check re-execution:** the protocol re-runs a random sample of requests on a trusted node and compares outputs; a mismatch slashes the operator's bond and cuts reputation | Low | **Build this.** Needs deterministic settings (temperature 0, fixed seed). |
| TEE attestation (the provider runs inside an enclave and signs from it) | Medium | Later. |
| zkML proofs | High | Out of scope. |

---

## Human guardrails (passkeys)

**In one line:** agents trade with each other on their own; humans approve the exceptions with a passkey.

**The rule: a passkey can only restrict an agent or co-sign one of its actions. It can never move funds alone.** Passkeys sign with P-256 ECDSA, which a quantum computer could break. If a passkey alone could spend or replace the PQ key, every agent would be only as quantum-safe as its human's phone.

**What the passkey does:**

| # | Role | What the human does | An attacker who breaks the passkey can… |
|---|---|---|---|
| 1 | **Sets the spending policy** | Signs the agent's limits: max price per call, daily spend, max channel deposit, minimum provider reputation, allowed/blocked providers | Not loosen anything. Raising a limit also needs the PQ signature plus a timelock. They can only make limits stricter. |
| 2 | **Approves exceptions** | Normal calls run without the human. Anything outside policy (a channel above the cap, a provider with low reputation, a price above the limit) becomes a pending action until the human approves with Face ID or a fingerprint | Nothing alone. These actions need **both** the PQ signature **and** the passkey. |
| 3 | **Kill switch** | Freezes the agent, closes its channels, revokes a service subname | Freeze it: a nuisance, but no money lost |
| 4 | **Recovery** (stretch) | If the PQ key is lost, the passkey starts a key rotation after a 7-day timelock; the current PQ key can cancel it | Start a rotation the real key cancels |

**Build 1, 2 and 3.** Leave 4 for later.

**Flow:**

```
buyer agent wants to open a channel to llama-70b.alice.queue.eth
        │
        ▼
 within policy? ──yes──► PQ signature only → executes immediately
        │no
        ▼
 queued as a pending action (Hedera Schedule Service), human gets a notification
        │
        ▼
 human taps passkey ──► PQ signature + passkey → executes
        │ (no answer within 24h)
        ▼
 expires, nothing happens
```

**Works on both sides of a peer link:**
- **The buyer's human** caps what their agent spends.
- **The provider's human** caps what their agent accepts. For example: no channels from buyers with reputation below 50, and no queued work above a set amount.

**How it's built:**
- `AgentAccount` gets a `policy` and a `guardian` (the passkey's P-256 public key). `execute()` checks the policy, then either runs the call or stores a pending action.
- `approve(actionId, webauthnSig)` runs a pending action once the passkey signs it. `setPolicy` needs the passkey to tighten limits, and the passkey + PQ signature + timelock to loosen them.
- **Hedera's EVM has no P-256 precompile** (RIP-7212 at `0x100` is not in its precompile list). Use OpenZeppelin's `P256` + `WebAuthn` libraries, which fall back to plain Solidity (~300k gas). That's acceptable, since only exceptions need a passkey.
- **Approval page:** a small web page signs the pending action's hash with the browser's WebAuthn API (`navigator.credentials.get`).
- The operator name publishes `queue.guardian` (the passkey public key), so other agents can see a human is in the loop.

**Bounty fit:**
- **Bloxchain**: its prompt is "who may act… what must wait for review before settlement", which is roles 1 and 2.
- **Hedera Most Profitable Agent**: the agent must "keep running without you topping it up". Humans approve only exceptions, so routine earning and spending keep running.
- **Hedera guardrails** extra point.

---

## The quantum-safe wallet

Reference project: [Quantum Smart Wallet](https://github.com/andreysobol/quantum-smart-wallet) (ETHGlobal). It uses SLH-DSA-SHA2-128s (FIPS 205, hash-based). Public key is 32 B, signature is **7,856 B**, on-chain verification is about **1.1M gas**. The verifier `SlhDsaSha2_128s.sol` is MIT and needs only the SHA-256 precompile.

**What we can reuse:**

| Piece | Reusable? |
|---|---|
| SLH-DSA Solidity verifier | **Yes.** Works on Hedera's EVM. Credit them in the README. |
| Rust/WASM signer (`rslh`/`slhts`) | **Yes**, on our agent server. `@noble/post-quantum` also has SLH-DSA; test that its signatures pass their verifier byte for byte. |
| `QuantumAccount` | **The idea only.** It's built on EIP-8141 frame transactions, which exist only on their devnet. |
| `ENSVault` pattern | **Yes.** A vault owns the ENSv2 name (an ERC-1155 token a contract wallet can't receive). The wallet controls the vault; the name resolves to the wallet. |
| Their devnet | **No.** ENS names must be on Sepolia or mainnet. |

**Our version, built when an operator registers:**

1. Generate an SLH-DSA key pair for the agent. Encrypt the secret key at rest.
2. Deploy an `AgentAccount` on Hedera through a factory. It stores the 32-byte public key and uses a relayer pattern:
   ```
   execute(target, value, data, nonce, slhSignature)
     → verify SLH-DSA over keccak(chainId, address(this), nonce, target, value, data)
     → nonce++ → call
   ```
   Any relayer can submit and pay gas with an ordinary key, but **only the PQ signature can move funds.**
3. Associate the HTS tokens it will hold (USDC).
4. On Sepolia, an `ENSVault` owns `<operator>.queue.eth`. The name's Hedera `addr` points to the `AgentAccount`, and `queue.pq-pubkey` publishes its key.

**Fits Hedera's size limit:** normal transactions cap at 6 KB, but jumbo Ethereum transactions (HIP-1086) allow up to about 128 KB of call data, so a 7.9 KB signature fits through the JSON-RPC relay.

**Claim it precisely:** "every agent's funds and receipts are controlled by a post-quantum key", not "Queue is quantum-safe".
- **Still classical ECDSA:** the relayer that pays gas, Hedera's node signatures, and the vault's controller on Sepolia (unless we also deploy the verifier there, ~1.1M gas).
- **The secret keys live on our server.** Their storage is the real risk.

---

## Demo flow (target)

1. Two operators register live: `alice.queue.eth` (serves a model) and `bob.queue.eth` (a research agent).
2. Bob's research service gets a job from an outside agent, which pays it through a channel.
3. Bob resolves `*.queue.eth`, picks `llama-70b.alice.queue.eth` by price and reputation, opens a channel, and pays per call with PQ vouchers.
4. Receipts stream to HCS; reputation updates; Bob's margin shows in his ledger.
5. Channels close on Hedera: two SLH-DSA verifications, visible on HashScan.
6. Bob tries to open a channel above his policy cap. It becomes a pending action; Bob's human approves it with a passkey on their phone, and it executes.
7. A spot check catches a deliberately dishonest third provider, slashes its bond, and the pruning loop revokes its service subname.

---

## Still to decide

- [ ] Where inference actually runs for the demo: a hosted API wrapped by the provider agent, or a local open model (needed for deterministic spot checks).
- [ ] How outside counterparties will pay us during the hackathon (Hedera's revenue rule). Post in the ETHGlobal/Hedera Discord and offer free starter credits?
- [ ] Discovery: a directory contract indexing `queue.eth` subnames, or reading ENS records only? Hedera gives extra points for discoverability through UCP or a directory.
- [ ] Voucher channels vs. the session-key fallback: try the channel first, cut to the fallback if it's not working by mid-hackathon.
- [ ] Protocol fee size, and the operator bond size for slashing.
- [x] Do `@noble/post-quantum` SLH-DSA signatures pass their Solidity verifier? Yes (checkpoint 3); signing takes ~1.7 s.
- [ ] Does x402 on Hedera accept a custom voucher in its payment header, or do we wrap x402 around channel vouchers ourselves?
- [ ] Pending actions: store them in `AgentAccount` ourselves, or use Hedera Schedule Service scheduled transactions (which also expire on their own)?
- [ ] Which limits go in the first policy version: per-call price, daily spend, channel deposit cap, minimum provider reputation?
- [ ] Do OpenZeppelin's `P256`/`WebAuthn` libraries deploy and verify correctly on Hedera testnet, and what's the real gas cost?
- [x] Register `queue.eth` on live Sepolia ENSv2. Done 2026-12-04, owner `0xDBC2…d90F`, expires 2027-12-04. Subregistry and resolver are still unset.

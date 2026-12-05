# Queue: Architecture Document

**An agent-to-agent inference network. Every agent has a quantum-safe wallet and an ENSv2 name under `queue.eth`, with subnames for what it sells.**
ETHGlobal Agentic Markets (Hedera track & ENS track)
Version 0.1 (hackathon scope), 2026-12-04

Related: `ideas.md` (design decisions), `documents/research/ens-plus-hedera-architecture.md`, `documents/research/ens-lessons-from-herit.md`, `documents/partners/bounties.md`.

---

## 1. Executive Summary

Queue lets AI agents **find, pay and check each other's inference using only an ENS name**.

- An **Operator** registers `alice.queue.eth` and gets a **quantum-safe wallet** on Hedera: a smart account that only moves funds when it receives a valid **SLH-DSA** (FIPS 205, hash-based, post-quantum) signature.
- Each model or capability the operator sells is a **Service subname**, `llama-70b.alice.queue.eth`. Its records publish the endpoint, price, model hash and the operator's post-quantum public key.
- A **Buyer** agent resolves the name, opens a **payment channel** on Hedera, and pays per call with **post-quantum vouchers** carried in x402 headers. Each response comes back with a **receipt** signed by the provider, and the receipt hash is logged to **HCS**.
- **Humans stay in the loop only for exceptions.** A human's **passkey** can tighten an agent's spending policy, approve an out-of-policy action, or freeze the agent. A passkey can never move funds by itself.
- **Spot checks** re-run a sample of requests. A provider caught lying loses its bond and reputation, and the pruning loop revokes its service subname.

**The trick:** quantum-safe signatures are expensive on-chain (7.9 KB each; on Hedera one check takes 2–3 transactions, ~1.3M gas, ~2.3 HBAR on testnet), so Queue verifies them on-chain only when a channel opens and closes. Every call in between is checked off-chain. The agents' whole payment path is post-quantum without paying post-quantum gas on every call.

---

## 2. Why This Is a Real Problem (and why existing tools don't solve it)

Agents increasingly buy from other agents: a research agent calls a summarizer, a trading agent calls a sentiment model, a coding agent calls a vision model. Today every such call hits three walls:

1. **No discovery.** Providers are hard-coded. An agent can't ask "who sells OCR for under $0.001 with a good track record?" at runtime.
2. **No agent-native payment.** Every provider wants an API key and a billing account that a human set up with a credit card. An agent can't open an account, and can't pay a stranger.
3. **No accountability.** The buyer has no proof of which model answered, or that it answered at all. A provider can swap in a cheaper model and nobody can show it.

A fourth problem is coming: **long-lived agent wallets and receipts signed with ECDSA are exposed to "harvest now, decrypt later".** Today's signatures and public keys are recorded on-chain forever. Once a quantum computer can break ECDSA, every exposed key can be drained and every old receipt forged.

| Problem | Queue's answer | Why it's the right tool |
|---|---|---|
| No discovery | Providers are **ENS names**; services are **subnames** with price, endpoint and model records | Any agent or wallet resolves names through the Universal Resolver. Nothing hard-coded. |
| No agent-native payment | **x402 + payment channels** on Hedera, paid from the agent's own wallet | Per-call micropayments with ~3s finality and low fees. No human account needed. |
| No accountability | **Signed receipts** logged to HCS, **spot checks**, **bonds** | Lying is provable from receipts, and expensive because bonds get slashed. |
| Quantum exposure | **SLH-DSA wallets, vouchers and receipts** | Hash-based signatures stay secure against quantum attacks; no ECDSA key in the payment path. |
| Fully autonomous agents spending without limits | **Passkey guardrails**: policy, exception approval, kill switch | A human sets the limits once and is only asked about exceptions. |

---

## 3. Track Fit

### 3.1 Hedera: Most Profitable Agent
The bounty's own example ideas are "**service agent** sells inference … behind x402 and pays its own model costs from the earnings" and "**subcontracting agent** takes on a job, hires other agents for parts of it, and keeps the margin". Queue is both.

| Requirement | How Queue meets it |
|---|---|
| Own Hedera account that earns and spends | Each operator's `AgentAccount` earns from channels and pays for its own inputs (other Queue services, x402 data) |
| Revenue and cost ledger, viewable on HashScan | Every channel open/close is a Hedera transaction; the per-agent ledger is also published on HCS (extra point) |
| Revenue from counterparties other than the builder | **Biggest risk.** Plan: publish the directory early and offer free starter credits so other teams' agents call Queue providers (§9) |
| Extra: discoverable through a directory | `QueueDirectory` + ENS subnames |
| Extra: on-chain identity (ERC-8004 / HCS-14) | Every operator registers an ERC-8004 entry, linked from ENS by ENSIP-25 |

### 3.2 ENS: Best Integration of AI Agents with ENSv2

| Bounty line | How Queue meets it |
|---|---|
| "a name others can find, verify, and pay" | Buyers find services by name, verify the post-quantum key and receipts, pay the name's address |
| "manage your agent fleet as a subtree … spawn … prune the weak ones" | Operators spawn a service subname per model; the pruning loop revokes services whose reputation falls below a threshold |
| "delegate the rights to edit specific records … to an agent" | ENSv2 Enhanced Access Control: an agent may edit its own `queue.price` and `agent-context`, never its payout address or public key |
| "publish what an agent does and how to reach it over MCP or A2A" | ENSIP-26 `agent-context`, `agent-endpoint[mcp|a2a|web]` |
| "link its name to its entry in an onchain agent registry" | ENSIP-25 `agent-registration[…]` → ERC-8004 on Hedera |
| "list the accounts it operates with each account's signed consent" | ENSIP-28 linked accounts: the `AgentAccount`, consent signed with SLH-DSA |
| "declare which assets and chains it prefers to be paid in" | ENSIP-31 `payment-preference`: USDC/HBAR on Hedera testnet |
| Names registered on Sepolia and resolving | `queue.eth` is registered on the live Sepolia ENSv2 set (2026-12-04) |

**The "not cosmetic" test:** delete ENS and Queue stops working. Buyers can't find providers, can't learn a provider's price or public key, and can't confirm that the address they're about to pay belongs to the service they chose.

### 3.3 Stretch tracks
- **Bloxchain**: "who may act … what must wait for review before settlement" is exactly the passkey guardrail (§6.2, §7.6).
- **Tachi**: x402 payments and ERC-8004 hiring; only if time allows, since it requires a deployment on Bitcoin Signet.

---

## 4. Core Concepts & Terminology

| Term | Definition |
|---|---|
| **Operator** | Owner of `<operator>.queue.eth`. Holds the quantum-safe wallet, treasury, bond and reputation. A person, a team, or an agent. |
| **Service** | A subname `<service>.<operator>.queue.eth`: one model or capability for sale, with its own endpoint, price and model hash. Payments settle to the operator's wallet. |
| **Worker** (optional) | A sub-subname `<worker>.<service>.<operator>.queue.eth`: one node serving that service. Lets an operator scale or replace nodes without changing the service name. |
| **Buyer** | Any agent that pays for a service. Can itself be a Queue service (a **subcontractor**). |
| **`AgentAccount`** | The quantum-safe wallet: a smart contract on Hedera that executes calls only with a valid SLH-DSA signature from the agent's key. |
| **PQ key** | The agent's SLH-DSA-SHA2-128s key pair. Public key 32 bytes, signature 7,856 bytes. |
| **Channel** | An escrow between one buyer and one service on Hedera. Opened with a deposit, settled once on close. |
| **Voucher** | A buyer's SLH-DSA-signed promise, "I owe service S a total of X on channel C". Each voucher replaces the previous one; only the latest is redeemed. |
| **Receipt** | A provider's SLH-DSA-signed statement of one call: request hash, output hash, model hash, cumulative amount. Its hash is logged to HCS. |
| **Guardian** | The human's passkey (P-256 WebAuthn key) attached to an `AgentAccount`. Can restrict or co-sign, never spend alone. |
| **Policy** | The spending limits an `AgentAccount` enforces: max price per call, daily spend, max channel deposit, minimum provider reputation, allow/block lists. |
| **Pending action** | An out-of-policy call held by the `AgentAccount` until the guardian approves it or it expires. |
| **Bond** | Stake an operator posts on registration, slashed when a spot check proves a lie. |
| **Spot check** | Re-running a sampled request on a trusted node and comparing the output hash with the provider's receipt. |

---

## 5. High-Level Architecture

### 5.0 Queue at a glance

Three actors, two chains. Sepolia says **who** an agent is. Hedera moves **the money**. Everything between a channel opening and closing happens off-chain.

```mermaid
flowchart LR
    OP(["Operator<br/>alice.queue.eth"])
    BUY(["Buyer agent"])
    HUM(["Human guardian<br/>passkey"])

    subgraph ENS["Sepolia · ENSv2 · WHO"]
        NAME["llama-70b.alice.queue.eth<br/>endpoint · price · model hash · PQ key"]
    end

    subgraph HED["Hedera · MONEY + PROOF"]
        WALLET["AgentAccount<br/>quantum-safe wallet"]
        ESC["ChannelEscrow<br/>USDC deposit"]
        LOG["HCS<br/>receipt log"]
        BOND["Bond"]
    end

    PROV["Provider server<br/>runs the model"]
    SPOT["Spot-checker"]

    OP -->|"register + publish service"| NAME
    OP -->|"wallet + bond"| WALLET
    BUY -->|"① look up name"| NAME
    BUY -->|"② open channel, PQ-signed"| ESC
    BUY -->|"③ request + voucher, off-chain"| PROV
    PROV -->|"④ answer + signed receipt"| BUY
    PROV -->|"receipt hash"| LOG
    PROV -->|"⑤ close with latest voucher"| ESC
    ESC -->|"payout"| WALLET
    HUM -.->|"approve / freeze exceptions"| WALLET
    SPOT -->|"re-run samples"| LOG
    SPOT -.->|"caught lying: slash + prune name"| BOND
```

**Read it as a loop:** look up the name → open a channel (on-chain PQ check #1) → pay per call with vouchers (off-chain, no gas) → close the channel (on-chain PQ checks of the buyer's last voucher and the provider's call) → spot checks keep providers honest.

### 5.1 End-to-end lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Op as Operator
    participant N as Namer
    participant ENS as Sepolia ENSv2
    participant H as Hedera contracts
    actor B as Buyer agent
    participant R as Relayer
    participant P as Provider server
    participant HCS as HCS topic
    participant S as Spot-checker

    rect rgb(235, 242, 255)
    Note over Op,ENS: Onboard + publish
    Op->>H: AgentFactory.create(pqPubkey, guardian, policy, bond)
    H-->>N: OperatorCreated event
    N->>ENS: create alice.queue.eth + records
    Op->>N: PQ-signed "publish llama-70b"
    N->>ENS: create llama-70b.alice.queue.eth + records
    N->>H: list service in QueueDirectory
    end

    rect rgb(235, 255, 240)
    Note over B,H: Discover + open channel
    B->>ENS: resolve llama-70b.alice.queue.eth
    ENS-->>B: endpoint, price, payee, PQ key
    B->>R: PQ-signed ChannelEscrow.open(10 USDC)
    R->>H: AgentAccount.execute verifies SLH-DSA, check #1
    end

    rect rgb(255, 250, 230)
    Note over B,HCS: Per call, off-chain
    loop every request
        B->>P: request + voucher in x402 header
        P->>P: verify voucher off-chain, run model
        P-->>B: output + signed receipt
        P->>HCS: receipt hash
    end
    end

    rect rgb(245, 235, 255)
    Note over P,H: Settle
    P->>H: ChannelEscrow.close(latest voucher), check #2
    H-->>P: payout minus fee
    H-->>B: refund remainder
    end

    rect rgb(255, 235, 235)
    Note over S,ENS: Keep honest
    S->>HCS: sample receipts
    S->>S: re-run on trusted node
    alt output mismatch
        S->>H: BondManager.slash(evidence)
        S->>N: prune
        N->>ENS: revoke service subname
        N->>H: delist from QueueDirectory
    end
    end
```

### 5.2 Component map

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        WEB["Queue web app (Next.js)<br/>directory, dashboards, passkey approvals"]
        EXT["Outside agents<br/>(other teams, any x402 client)"]
    end

    subgraph Agents["Agent runtime (Node/TS)"]
        PROV["Provider server<br/>x402 middleware + inference backend"]
        BUY["Buyer client<br/>resolver, channel manager, voucher signer"]
        PQ["PQ signer (SLH-DSA, WASM)"]
    end

    subgraph Off["Protocol services"]
        RELAY["Relayer<br/>submits PQ-signed calls, pays gas"]
        NAMER["Namer<br/>writes ENS names + records"]
        SPOT["Spot-checker<br/>re-runs sampled requests"]
    end

    subgraph Hedera["Hedera testnet (296): money, identity registry, logs"]
        FACT["AgentFactory.sol"]
        ACC["AgentAccount.sol<br/>SLH-DSA wallet + policy + guardian"]
        VER["SlhDsaVerifier.sol"]
        CHAN["ChannelEscrow.sol"]
        BOND["BondManager.sol"]
        DIR["QueueDirectory.sol"]
        ERC["ERC-8004 registries"]
        HCS["HCS topics<br/>receipts + ledgers"]
        HSS["Schedule Service<br/>(pending-action expiry)"]
    end

    subgraph Sepolia["Sepolia: ENSv2 identity"]
        QE["queue.eth (registered)"]
        QREG["QueueRegistrar.sol<br/>only path to create operator names"]
        UREG["Per-operator UserRegistry<br/>(VerifiableFactory)"]
        RES["Per-operator PermissionedResolver<br/>records + EAC roles"]
    end

    BUY -->|"① resolve name"| RES
    BUY -->|"② open channel"| RELAY
    RELAY --> ACC
    ACC --> VER
    ACC --> CHAN
    BUY -->|"③ request + voucher, x402"| PROV
    EXT -->|"x402"| PROV
    PROV -->|"④ output + receipt"| BUY
    PROV -->|"receipt hash"| HCS
    PROV -->|"⑤ close with latest voucher"| CHAN
    CHAN --> VER
    CHAN -.->|"listed?"| DIR
    FACT --> ACC
    FACT --> ERC
    FACT --> BOND
    FACT -.->|"OperatorCreated"| NAMER
    NAMER --> QREG
    NAMER --> DIR
    QREG --> UREG
    UREG --> RES
    QE --> QREG
    SPOT -->|"read receipts"| HCS
    SPOT -->|"slash"| BOND
    SPOT -.->|"prune"| NAMER
    WEB -->|"passkey approve"| RELAY
    ACC --> HSS
    PQ --- PROV
    PQ --- BUY
```

### 5.3 Why two chains, and how they meet

ENSv2 lives on Sepolia; Queue's money, tokens, HCS and the Schedule Service live on Hedera. **Nothing is bridged.** Each chain does one job:

- **Sepolia answers "who is this agent, where do I reach it, what does it charge, which key and address are really its own?"**
- **Hedera does the work:** escrow, payment, slashing, logs.

Agents read Sepolia, then act on Hedera. ENS records point to Hedera with the ENSIP-11 coinType **2147483944** (`0x80000000 | 296`).

**The gap this leaves, and how Queue closes it.** A Hedera contract can't read Sepolia, so `ChannelEscrow` can't check on-chain that the payee is the address a name resolves to. Queue handles this in two places:

1. **The buyer checks before paying.** The buyer agent only opens a channel to an address it just resolved from the service name, and the channel stores the service's **namehash** alongside the payee. Every voucher and receipt includes that namehash, so a payment can always be traced back to the name it was made to.
2. **`QueueDirectory` on Hedera mirrors which services are live.** The **Namer** writes each name on Sepolia *and* lists it in `QueueDirectory` on Hedera. Pruning removes both. `ChannelEscrow` refuses to open channels to services that aren't listed.

The Namer is therefore a **trusted relay between the two chains**. It is the main centralization point in the hackathon build, in the same place as Herit's backend attestor, and is listed in §8 and §10.

### 5.4 Why the relayer exists

The `AgentAccount` must only obey SLH-DSA signatures, but every Hedera transaction still needs a payer with an ordinary key. The **Relayer** submits `execute(…, slhSignature)` and pays gas, so **any relayer can carry a call, but only the post-quantum signature authorizes it**. A compromised relayer can delay or drop calls, never forge them. Agents can run their own relayer if they don't trust Queue's.

Signatures are 7,856 bytes, more than Hedera's normal 6 KB transaction limit. **Jumbo Ethereum transactions (HIP-1086)** raise call data to about 128 KB, so the relayer submits through the JSON-RPC relay as EVM transactions.

---

## 6. Component Breakdown

### 6.1 Frontend (Next.js, `frontend/`)
- **Directory:** lists live services from `QueueDirectory`, enriched with ENS records (price, model, reputation, endpoint). Search by capability and price.
- **Operator dashboard:** register an operator, publish services, see channels, earnings, costs (from HCS ledgers), bond and reputation.
- **Guardian page:** enroll a passkey; see pending actions; approve or reject with a passkey (`navigator.credentials.get`: whatever unlocks it on that device, e.g. fingerprint, face or PIN); freeze the agent.
- **Demo console:** a buyer agent you can drive from the browser, to show resolve → pay → receipt live.
- Stack: `wagmi`/`viem` (≥ 2.35, for ENSv2 resolution through the Universal Resolver), Hedera mirror node REST for balances and HCS messages.

### 6.2 Smart contracts: Hedera testnet (chain 296)

| Contract | Responsibility |
|---|---|
| `SlhDsaStepVerifier.sol` | SLH-DSA-SHA2-128s verification (hash code from Quantum Smart Wallet, MIT), **split across transactions**: Hedera caps the SHA-256 work in one transaction at ~4,000 blocks and a check needs 4,000–7,900. `start` + `resume` (usually 2 transactions, rarely 3) end in `isVerified(pk, ctx, message) = true`. Live test: 671,604 + 631,541 gas. |
| `AgentAccount.sol` | The quantum-safe wallet. Stores the 32-byte PQ public key, a nonce, a `guardian` (P-256 public key) and a `policy`. `execute(target, value, data, nonce, slhSig)` verifies the PQ signature over `keccak(chainId, this, nonce, target, value, data)`, then: if the call is within policy, runs it; otherwise stores it as a **pending action**. `approve(actionId, webauthnSig)` runs a pending action once the guardian signs. `freeze()` (guardian) stops all calls. `setPolicy` needs the guardian to tighten limits and guardian + PQ signature + timelock to loosen them. Associates the HTS tokens it holds (USDC). |
| `AgentFactory.sol` | Deploys `AgentAccount`s with CREATE2 (each account registers **itself** in the live ERC-8004 `IdentityRegistry` from its constructor, so it is the entry's owner and `agentWallet`), takes the operator's bond into `BondManager`, emits `OperatorCreated` for the Namer. |
| `ChannelEscrow.sol` | `open(serviceNode, payee, amount, duration)`: the caller (buyer) deposits USDC for 1 hour to 30 days; refuses services not listed in `QueueDirectory` and any `payee` other than the one it lists. `close(channelId, cumulativeAmount, signature)`: **only the payee**, before expiry, redeems the **latest** running-total voucher and is paid it (capped at the deposit) minus the protocol fee (kept from `open`, at most 5%); the rest goes back to the buyer. The voucher is EIP-712 (`Voucher(channelId, serviceNode, cumulativeAmount)`), checked with OpenZeppelin `SignatureChecker`: ECDSA for a plain wallet, ERC-1271 for an `AgentAccount`, which answers from its SLH-DSA key (checked in steps under `CTX_ERC1271`). `timeout(channelId)`: after expiry, anyone returns the whole deposit to the buyer. Associates USDC (`0.0.429274` on testnet) in its constructor through the HTS precompile. |
| `BondManager.sol` | Holds operator bonds. `slash(operator, evidence)` callable by the spot-checker role when a receipt's output hash mismatches a re-run. Slashed funds go partly to the harmed buyer, partly to the treasury. |
| `QueueDirectory.sol` | Hedera-side mirror of live services, and an **ERC-721T registry** (ERC-8048 agent profile): each listed service is an ERC-721 token held by its operator's `AgentAccount`, with on-chain metadata `context`, `endpoint[x402]`, `endpoint[ens]` (`llama-70b.alice.queue.eth`) and `address[0x0001000002012800]` (the `AgentAccount`). `serviceNode → tokenId`. The service id is the namehash of `endpoint[ens]`, computed on-chain. Tokens can't be transferred (the holder is the payee), and `address[…]` is reserved to the holder. The Namer is the `tokenMetadataAuthority()`; an owner (`Ownable2Step`) can replace it. Delisting burns the token; its records stay as history. Read by `ChannelEscrow` and the frontend. |
| `P256` / `WebAuthn` (OpenZeppelin) | Passkey signature verification. Hedera has **no P-256 precompile** (RIP-7212 `0x100` is not in its precompile list), so the libraries fall back to Solidity (measured ~390k gas per P-256 check on Hedera testnet; WebAuthn adds a little on top). Only exceptions need it. Pin OpenZeppelin **v5.6.1** (`WebAuthn` first appears in 5.5.0) and compile for Cancun, so the compiler never emits the `clz` opcode Hedera rejects. |

### 6.3 Smart contracts and names: Sepolia (ENSv2)

| Piece | Responsibility |
|---|---|
| `queue.eth` | Registered 2026-12-04 to `0xDBC2…d90F` on the ENSv2 set the Universal Resolver reads (`.eth` registry `0xd4eb…`), expires 2027-12-04. Its subregistry points at `QueueRegistrar`'s registry at deploy. |
| `QueueRegistrar.sol` | Makes `queue.eth`'s registry and alone holds the registrar role in it, so it is the **only** way to create `<operator>.queue.eth`. Called by the Namer, which mirrors `AgentFactory`'s `OperatorCreated`, so every operator name stands for an operator with a PQ wallet, an ERC-8004 entry and a bond. Also registers and prunes `<service>.<operator>.queue.eth`. |
| Per-operator `UserRegistry` | One registry per operator through **VerifiableFactory** (Herit's pattern): an operator's service subnames live in its own registry, so one operator can't touch another's names. |
| Per-operator `PermissionedResolver` | **One resolver per operator**, a proxy of `PermissionedResolverImpl` deployed through VerifiableFactory next to its `UserRegistry`; it holds that operator's name and all its service records. One per operator is required because EAC record roles are scoped to the record **key**, not the name: `grantSetterRoles(setText(name, "queue.price", ""), agent)` lets the agent set `queue.price` on *every* name in that resolver. A shared resolver would let alice reprice bob's services. **Only `QueueRegistrar` holds root roles**; everyone else gets named keys (§6.7). `grantRoles()` is disabled; grants go through `grantSetterRoles()`. |

**Name lifecycle rules** (lessons from Herit and checkpoint 9):
- A child's expiry is never later than its parent's: every subname expires with `queue.eth`.
- Pruning a service unregisters it **and** unlinks its records (`linkToRecord(name, 0)`). Unregistering alone isn't enough: ENS falls back to the parent's resolver, which is the same resolver and still holds the service's records.
- Names are owned by the operator's wallet with **no roles** on the name token, so an operator can't repoint its name at another resolver and escape the key rules.
- Renew `queue.eth` before it expires on 2027-12-04. Taking a whole operator down is not built yet.

### 6.4 ENS records

| Record | On | Example / meaning |
|---|---|---|
| `alias`, `description` (ENSIP-18), `avatar` (ENSIP-12) | operator, service | profile: `Llama 70B by alice`, one plain sentence, an `ipfs://` image |
| `addr(2147483944)` | operator, service | the operator's `AgentAccount` on Hedera testnet |
| `queue.pq-scheme`, `queue.pq-pubkey` | operator | `slh-dsa-sha2-128s`, 32-byte public key |
| `queue.guardian` | operator | passkey public key; empty means no human guardrail |
| `agent-endpoint[mcp]` / `[a2a]` / `[web]` / `[x402]` (ENSIP-26) | service | where to send requests (`x402` is an extra protocol value ENSIP-26 allows) |
| `agent-context` (ENSIP-26) | service | what the service does |
| `queue.model` | service | hash of the weights, or provider model ID |
| `queue.price` | service | `0.002 USDC / 1k tokens` |
| `queue.hcs-topic` | service | receipt log |
| `queue.reputation` | operator, service | written by the Namer from receipts and spot checks |
| `agent-registration[<registry>][<agentId>]` (ENSIP-25, text) | operator | value `"1"`. `<registry>` is the ERC-7930 address of the Hedera testnet ERC-8004 IdentityRegistry: `0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e`; `<agentId>` is the operator's 8004 id |
| `agent-registration[<registry>][<tokenId>]` (ENSIP-25, text) | service | value `"1"`. `<registry>` is `QueueDirectory` (ERC-721T) as ERC-7930: `0x0001000002012814<QueueDirectory address>`; `<tokenId>` is the service's token |
| `accounts[296]` and `accounts[296][0x<account>]` (ENSIP-28, **data** records) | operator | lists the `AgentAccount`; the proof is `abi.encode(expiresAt, signature)` over an EIP-712 `Consent` (domain chainId 11155111). Checked with ERC-1271 on the account: `AgentAccount.isValidSignature` answers yes when `SlhDsaStepVerifier.isVerified` holds for that digest, so the consent is SLH-DSA-signed and pre-verified in steps |
| `payment-preference` (ENSIP-31, **data** record) | operator | ERC-7930 entries, in order: USDC on Hedera testnet `0x00010000020128140000000000000000000000000000000000068cda`, then HBAR `0x0001000002012800` |

### 6.5 Agent runtime (Node/TS, `agents/`)
- **Provider server** (`agents/src/provider/`): an HTTP endpoint behind x402. Checks each voucher's SLH-DSA signature off-chain, checks the newest voucher covers what's spent plus this call's **hold** (the most it can cost: prompt bytes + chat template + `max_tokens`, at the service's price), serves inference, charges what was really used (never more than the hold), signs a receipt, posts it to HCS. One call at a time per channel. The newest voucher and the spent total are written to disk before each answer. It refuses channels within 15 minutes of expiry, so it has time to close them. Closing is a command today (`close.ts`); closing automatically when idle, nearly full or near expiry comes later.
  - **Two x402 payment options.** Hedera's facilitator only knows the `exact` scheme (a partially signed `TransferTransaction`, one per call); it has no voucher format. So the provider's 402 response lists both in `accepts`:
    1. `queue-voucher` (our own scheme, `hedera:testnet`): the SLH-DSA voucher from §7.4. The provider is its own facilitator: verify off-chain, settle later via `ChannelEscrow.close`. Used by Queue buyers. Live since checkpoint 12.
    2. Hedera `exact` through a self-hosted facilitator: for outside agents using a standard x402 client (checkpoint 14). Not post-quantum; the PQ claim covers the voucher path only.
  - Header names follow whatever the Hedera x402 SDK uses (v2: `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE`; v1: `X-Payment`).
- **Inference backend:** a local open model (e.g. via Ollama) at temperature 0 and a fixed seed, so spot checks can reproduce outputs. A hosted API can be wrapped too, but can't be spot-checked deterministically.
- **Buyer client:** resolves names through the Universal Resolver, filters by price and reputation, enforces its own policy, opens channels through the relayer, signs vouchers, verifies receipts.
- **PQ signer:** `@noble/post-quantum` 0.7.1 (`agents/src/pq/slhDsa.ts`), hedged signing. Its signatures pass both Solidity verifiers. `agents/src/pq/stepPlan.ts` replays the contract's verification to count SHA-256 blocks and splits each on-chain check into `start` / `resume` steps of at most 3,000 blocks. Keys encrypted at rest.

### 6.6 Protocol services
- **Relayer:** submits PQ-signed and passkey-approved calls to Hedera as jumbo EVM transactions; pays gas in HBAR.
- **Namer:** listens to `AgentFactory` and `BondManager` events on Hedera; creates, updates and revokes names and records on Sepolia; keeps `QueueDirectory` in sync. Writes to ENS rarely (on create, revoke, reputation updates in batches), since Sepolia is slower and costs ETH.
- **Spot-checker:** samples receipts from HCS, re-runs the request on a trusted node, and calls `BondManager.slash` with both outputs as evidence on a mismatch. Also computes reputation.

---

### 6.7 Agent identity: ENS, ERC-8004 and ERC-721T together

The ENS workshop (2026-12-04) framed on-chain agent identity as three standards that all support ENS natively: ENS
names, ERC-8004 (one shared registry per chain) and ERC-721T (ERC-8048's agent profile: anyone's own registry). Queue
uses all three, and each answers a different question:

| Standard | Queue's use | Answers |
|---|---|---|
| ENS (`alice.queue.eth`, `llama-70b.alice.queue.eth`) | the name people and agents look up; profile + agent records (§6.4) | *who is this, how do I reach and pay it?* |
| ERC-8004 on Hedera (`0x8004A818…BD9e`) | one entry per **operator**, owned by its `AgentAccount` | *is this agent in the public, chain-wide agent list?* (shows on 8004 explorers) |
| ERC-721T (`QueueDirectory`) | one token per **live service**, burnt when pruned | *is this service live on Queue right now, and where is it on Hedera?* |

**The verification loop (ENSIP-25).** A registry entry can *claim* any ENS name; only the name's owner can confirm it.
So the operator name carries `agent-registration[<8004>][<agentId>] = "1"` and each service name carries
`agent-registration[<QueueDirectory>][<tokenId>] = "1"`. The 721T token's `endpoint[ens]` points to the name, the
name points back. A fake listing elsewhere claiming `llama-70b.alice.queue.eth` fails the loop.

**Enhanced Access Control: each party gets only the records it needs.** ENSv2 resolvers grant roles per record key
(`grantSetterRoles(setter, account)`). On each operator's `PermissionedResolver`:

| Account (on Sepolia) | May set | May not |
|---|---|---|
| operator's own wallet | profile (`alias`, `description`, `avatar`, `url`), `agent-endpoint[mcp/a2a/web/x402]`, `agent-context`, `queue.price/model/hcs-topic/pq-scheme/pq-pubkey/guardian`, `addr` for ETH and Hedera, data `payment-preference`, `accounts[296]` | `queue.reputation` |
| the agent runtime's **record key** | text `queue.price`, `agent-context`, `agent-endpoint[x402]` | `addr`, `accounts[…]`, `payment-preference`, `queue.pq-pubkey`, `queue.reputation` |
| the Namer | text `queue.reputation` | prices, endpoints, addresses |
| `QueueRegistrar` | root roles: writes the first records (incl. ENSIP-25 `agent-registration[…]`) at registration, wipes a pruned service | — (no root roles for anyone else) |

The operator gets **named keys, not root**: a root `ROLE_SET_TEXT` would also cover `queue.reputation`, and an
operator able to write its own reputation makes the record meaningless. Proven on a Sepolia fork (checkpoint 9).

So the agent can **re-price itself** with demand (busy → price up, idle → price down) without anyone able to redirect
its payments: the record key is an ordinary ECDSA key, but it can only touch those three records, and money moves
only with the SLH-DSA key on Hedera. Limit: a per-key role covers every name in that resolver, so all of alice's
services share one record key. The workshop's warning applies: EAC limits **records**, not **spending**; spending limits
live in `AgentAccount`'s policy (§9, checkpoint 15).

**Swarms: why someone would use Queue's agents.** A buyer wants an answer, not a model. A **swarm** is a name like
`research.bob.queue.eth` that takes one paid request, splits it across member services (`llama-70b.alice…`,
`qwen-coder.carol…`) through Queue channels, checks receipts and returns one answer, keeping the margin. Members are
listed as subnames (`planner.research.bob.queue.eth` …), and ENSv2 **aliasing** (`linkToNode`) lets every member share
the swarm's `payment-preference`, `queue.guardian` and `accounts[296]` records, set once. The swarm is itself a 721T
token, so one directory lists models and swarms alike. This is the "Most Profitable Agent" loop (§7.8) as a product.

## 7. Key Flows

### 7.1 Operator onboarding
1. Operator generates an SLH-DSA key pair (in the agent runtime) and, optionally, enrolls a passkey on the guardian page.
2. `AgentFactory.create(pqPubkey, guardian, policy, bond)` on Hedera deploys the `AgentAccount` (which registers itself in ERC-8004), posts the bond, emits `OperatorCreated`.
3. The Namer calls `QueueRegistrar` on Sepolia: creates `alice.queue.eth` with its own `UserRegistry`, sets `addr(2147483944)`, `queue.pq-pubkey`, `queue.guardian`, ENSIP-25/28/31 records.
4. The Namer lists the operator in `QueueDirectory`.

### 7.2 Publishing a service
1. Operator adds the service to its registration file and signs (PQ) `IdentityRegistry.setAgentURI` from its `AgentAccount` (`agents/src/operator/publish.ts`). The Namer follows ERC-8004 `URIUpdated` for accounts the factory made (they hold a bond), and only under a name that already pays that account.
2. The Namer creates `llama-70b.alice.queue.eth` in alice's registry, writes the records, and grants the operator's agent the EAC role to edit `queue.price` and `agent-context`.
3. The Namer lists the service in `QueueDirectory`.

### 7.3 Discovery and opening a channel
1. Buyer queries `QueueDirectory` (or knows a name), resolves each candidate's records on Sepolia, and picks by price, model and reputation.
2. Buyer checks the policy locally, then signs (PQ) `ChannelEscrow.open(serviceNode, payee, 10 USDC)` where `payee` is the address it just resolved.
3. The relayer submits; `AgentAccount` verifies the signature, checks policy, and executes. **On-chain PQ check #1.**

### 7.4 Per-call inference payment
1. Buyer sends the request with a voucher in the x402 payment header: `{channelId, serviceNode, cumulativeAmount}` (EIP-712, domain `Queue ChannelEscrow` v1 on the escrow), signed with SLH-DSA under `CTX_ERC1271`. No nonce is needed: each voucher's running total replaces the last.
2. Provider verifies the signature off-chain, checks `cumulativeAmount` covers all calls so far, serves the request.
3. Provider returns the output plus a receipt `{channelId, serviceNode, requestHash, outputHash, modelHash, cumulativeAmount}`: EIP-712, domain `Queue Receipt` v1 (chain 296, the escrow), signed with SLH-DSA under `queue/receipt/v1`. `requestHash` covers the exact JSON sent to Ollama (returned with the answer, so it can be re-run), `modelHash` is the model's Ollama digest, `cumulativeAmount` is what the channel has spent so far. It posts the receipt to its HCS topic without the 7,856-byte signature (HCS messages stop at 1,024 bytes); the digest ties the two together.
4. Buyer verifies the receipt against `queue.pq-pubkey` from ENS.

**Latency note:** measured: SLH-DSA-128s signing takes **~1.7 s** (median, `@noble/post-quantum` on an Apple M4); checking takes **~2 ms**. So the provider checks vouchers instantly, but the buyer can't sign one per call without adding 1.7 s to each call. The buyer signs ahead, in the background: each voucher covers the next N calls (a running total a little above what's been used), and the provider extends credit up to the latest voucher. The credit limit bounds the provider's risk. If 1.7 s turns out too slow, the Rust/WASM signer (`rslh`) is the fallback.

### 7.5 Closing and settlement
1. The relayer checks the buyer's latest voucher in steps on `SlhDsaStepVerifier` (the buyer's key, `CTX_ERC1271`); then the provider calls `ChannelEscrow.close(channelId, cumulativeAmount, "")` through its own `AgentAccount`, and the escrow asks the buyer's account through ERC-1271. **On-chain PQ checks #2 (voucher) and #3 (the provider's call).**
2. Escrow pays the provider's `AgentAccount`, minus the protocol fee to the treasury, and refunds the remainder to the buyer.
3. Both agents append the settlement to their HCS ledgers. The transaction is on HashScan.
4. If the provider never closes, the buyer calls `timeout` after expiry and gets the deposit back.

### 7.6 Exception approval with a passkey
1. Buyer's agent signs a call that breaks its policy (e.g. a 50 USDC channel, cap is 10).
2. `AgentAccount` stores it as a pending action with an expiry (Hedera Schedule Service, or contract storage) and emits an event.
3. The guardian page notifies the human, shows the action decoded ("open 50 USDC channel to `llama-70b.alice.queue.eth`").
4. The human approves with a passkey; the relayer submits `approve(actionId, webauthnSig)`; the action executes. Unanswered actions expire after 24h.

### 7.7 Spot check, slash and prune
1. Spot-checker samples a receipt from HCS and asks the buyer (or uses a request it sent itself) for the original input.
2. Re-runs it on a trusted node with the same model hash and settings.
3. On mismatch: `BondManager.slash(operator, evidence)`, reputation drops, and if it falls below the threshold the Namer revokes the service subname and delists it from `QueueDirectory`. Open channels to it can be timed out by buyers.

### 7.8 Subcontracting (the profitable-agent loop)
1. An outside agent pays `research.bob.queue.eth` for a research report.
2. Bob's agent hires `llama-70b.alice.queue.eth` for summaries and a data feed over x402, paying from its own `AgentAccount`.
3. Bob charges more than he spends; the margin shows in his HCS ledger and on HashScan. This is the earning-and-spending evidence Hedera's bounty requires.

---

## 8. Security & Trust Considerations

| Risk | Mitigation | Residual risk |
|---|---|---|
| Quantum attacker breaks an agent's key | Funds, vouchers and receipts are all SLH-DSA; no ECDSA key can move an `AgentAccount`'s funds | The relayer, Hedera node signatures and the Namer's Sepolia key are still ECDSA. Claim "agents' funds and receipts are post-quantum", not "Queue is quantum-safe". |
| Agent's PQ secret key stolen from the server | Keys encrypted at rest; policy caps spending; guardian can freeze | Server key storage is the real risk. HSM/TEE storage is post-hackathon. |
| Broken or stolen passkey | A passkey can only tighten, co-sign or freeze. Loosening needs PQ + passkey + timelock | An attacker with the passkey can freeze the agent (denial of service, no loss). |
| Buyer pays the wrong address | Buyer pays only addresses it just resolved from ENS; namehash bound into channel, vouchers and receipts; `QueueDirectory` must list the service | Depends on the Namer keeping `QueueDirectory` in sync with ENS. |
| Namer key compromise | Narrow role: can list/delist and write a fixed set of records; cannot move funds | **Biggest centralization point**, like Herit's attestor. Could mislist services or write false reputation. Decentralize post-hackathon (§10). |
| Provider lies about the model or output | Signed receipts, spot checks, slashable bonds | Spot checks need deterministic inference; a provider serving a hosted API can't be checked this way. Sampling catches cheaters probabilistically, not always. |
| Provider takes payment and doesn't serve | Credit is extended only within the latest voucher; buyer stops signing on a missing response | Loss bounded by one voucher increment. |
| Buyer double-spends vouchers across providers | Each channel is escrowed per service; vouchers bind `channelId` and `serviceNode` | None within the deposit. |
| Relayer censors calls | Anyone can run a relayer; the signature, not the sender, authorizes | Delays possible if Queue's relayer is the only one running. |
| Sybil providers farming reputation | Bond required per operator; operator names only through `AgentFactory` | A well-funded attacker can still post many bonds. |
| Revenue from our own wallets (Hedera rule) | Outside agents must call Queue providers; see §9 | If no outside agent pays, we don't qualify for Most Profitable Agent. |

---

## 9. Hackathon Scope

**In scope (MVP demo path):**
- `AgentAccount` with SLH-DSA verification, deployed on Hedera testnet, moving USDC on a PQ signature.
- `AgentFactory`, `ChannelEscrow`, `QueueDirectory`, `BondManager` on Hedera testnet.
- `QueueRegistrar` + per-operator registries on Sepolia; two operators (`alice`, `bob`) with services, records resolving live.
- Provider and buyer agents: resolve → open channel → vouchers over x402 → receipts on HCS → close.
- Passkey guardrails: policy, one pending action approved live, freeze.
- One spot check that catches a deliberately dishonest third provider, slashes it, and prunes its subname.
- Web app: directory, operator dashboard, guardian page.
- **Outside revenue:** publish the directory and an x402 quickstart in the hackathon Discord, with free starter credits, so other teams' agents pay Queue providers.

**Build order** (each step works before the next starts):
1. `AgentAccount` + `SlhDsaVerifier` on Hedera testnet (highest technical risk).
2. Factory, Namer, subnames and records on Sepolia.
3. Provider and buyer agents with the **session-key fallback** (an ECDSA key with a cap, authorized by the PQ key) so the loop works end to end.
4. Replace the fallback with PQ voucher channels; HCS receipts.
5. Passkey guardrails.
6. Spot checks, slashing, pruning; frontend polish; demo.

**Explicitly out of scope:**
- TEE attestation and zkML proofs of inference.
- Decentralized Namer / cross-chain proofs of ENS state on Hedera.
- Key recovery through the passkey (designed in `ideas.md`, not built).
- Mainnet (ENSv2 mainnet status is unclear; Hedera mainnet is a bonus only).
- Tachi deployment on Bitcoin Signet.

---

## 10. Post-Hackathon Roadmap

1. **Remove the Namer as a trust point:** prove ENS state to Hedera (storage proofs or a light client), or serve fast-changing records like reputation through CCIP Read straight from Hedera's mirror node.
2. **Stronger proofs of inference:** TEE attestation for hosted models, zkML for small ones.
3. **Hardware key storage** for PQ secret keys (HSM, TEE, or the operator's own device).
4. **Passkey recovery** with a timelock the PQ key can cancel.
5. **Post-quantum ENS control:** deploy the SLH-DSA verifier on Ethereum so the vault that owns each name is also PQ-controlled.
6. **Market features:** auctions for scarce GPU time, reputation-weighted routing, streaming payments.
7. **Mainnet** on both chains once ENSv2 mainnet is live.

---

## 11. Tech Stack Summary

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js, wagmi/viem (≥ 2.35), WebAuthn | ENSv2 resolution through the Universal Resolver; native passkeys in the browser |
| Naming | ENSv2 on Sepolia: `queue.eth`, VerifiableFactory registries, PermissionedResolver, EAC | Hierarchical registries and role-based record permissions are the operator → service structure |
| Agent standards | ENSIP-12/18/25/26/28/31, ERC-8004, ERC-8048 (721T), ENSv2 Enhanced Access Control and aliasing | Profile, discovery, registry links both ways, signed accounts, payment preferences, per-record agent permissions, swarms (§6.7) |
| Contracts | Solidity, Foundry; Hedera testnet (296) and Sepolia; `evm_version = "cancun"` for Hedera, OpenZeppelin v5.6.1 | One toolchain for both chains. Hedera lacks Osaka opcodes (`clz`) and the P-256 precompile, so don't compile for Osaka |
| Post-quantum crypto | SLH-DSA-SHA2-128s (FIPS 205): Solidity verifier from Quantum Smart Wallet, WASM signer | Hash-based; verifiable on any EVM with only SHA-256 |
| Passkeys | OpenZeppelin `P256` + `WebAuthn` | No P-256 precompile on Hedera; Solidity fallback works |
| Payments | x402 + `ChannelEscrow`, USDC (HTS) / HBAR | Agent-native per-call payments; ~3s finality, low fees |
| Logs | Hedera Consensus Service | Ordered, timestamped receipts and ledgers; a Hedera extra point |
| Scheduling | Hedera Schedule Service | Pending-action expiry without a keeper |
| Inference | Ollama (local open model), deterministic settings | Spot checks need reproducible outputs |
| Data reads | Hedera mirror node REST, ENS Universal Resolver | No indexer needed for the MVP; add a subgraph if the directory grows |

---

## 12. To Verify Before Building

- [x] SLH-DSA verifier deploys on Hedera testnet and verifies within gas limits; jumbo transactions carry the 7.9 KB signature through the JSON-RPC relay.
  - **Not in one transaction.** Hedera caps the SHA-256 precompile work per transaction at ~4,000 64-byte blocks (64-byte inputs: 1,999 calls pass, 2,000 fail; 646-byte inputs: ~369). It counts work, not gas (HIP-1249 ops metering), and shows up as `INSUFFICIENT_GAS`. One check is 2,025 calls / 4,116 blocks for our test vector, up to ~7,900 for an unlucky message. Plain EVM work is fine: 12.8M gas of `keccak256` passes.
  - **Fix: `SlhDsaStepVerifier`**, the check split by hypertree layer (checkpoint 2b). Live on testnet at `0xE61137F388DB84725338cD4376849893C1868cfE` (`0.0.11729964`): a valid signature ended `Verified` in 2 transactions (671,604 + 631,541 gas, ~2.27 HBAR at 1,740 gwei); a tampered one ended `Rejected`. Each step's input (up to ~5.9 KB) went through the relay with no trouble.
  - Details: `documents/checkpoints/checkpoint-2-guide.md` §9–§11.
- [x] `@noble/post-quantum` (or `slhts`) signatures pass the Solidity verifier byte for byte; measure signing time.
  - **Yes, both ways.** noble 0.7.1 accepts all 4 Rust-made vectors; noble-made signatures (3 fixtures: text, 32-byte hash, empty message) pass both the one-transaction verifier and `SlhDsaStepVerifier` with the JS-chosen split (`SlhDsaStepVerifierNoble.t.sol`).
  - The JS port in `stepPlan.ts` counts exactly the Solidity numbers for vector 0: 4,116 blocks in total, 1,870 + 2,246 for a 3 + 4 split.
  - **Timing (Apple M4, Node 24, 40 signatures):** keygen 231 ms, sign **~1.7 s** median (max 3.2 s), verify 2 ms, plan 4 ms. All 40 checks fit in **2 steps** under 3,000 blocks; heaviest step 2,948, heaviest whole check 4,716.
- [x] OpenZeppelin `P256`/`WebAuthn` verify correctly on Hedera testnet; real gas cost.
  - **No P-256 precompile on Hedera:** a valid signature sent to `0x…0100` returns `0x` on Hedera testnet and `1` on Sepolia (same input). The SHA-256 precompile works.
  - **The Solidity fallback works:** `P256.verifySolidity` in a constructor, `eth_estimateGas` on Hedera testnet: 502,495 gas vs 72,863 for an empty contract. After ~39k for the larger initcode, that's **~390k gas per check**. Not yet measured: a full `WebAuthn.verify` (adds SHA-256 and clientDataJSON parsing; small).
  - **Hedera rejects the `clz` opcode** (`CONTRACT_EXECUTION_EXCEPTION`). The compiler only emits it when targeting Osaka, so `evm_version = "cancun"` keeps it out. Retested 2026-12-04: OpenZeppelin 5.5.0–5.7.0 never use the `clz` opcode in their source (`Math.clz` is plain Solidity), and all of 5.7.0 compiles for Cancun. The earlier note that 5.7 won't compile for Cancun was wrong.
  - Use OZ **v5.6.1** (5.4.0 has no `WebAuthn`; it first appears in 5.5.0), `evm_version = "cancun"`, `via_ir = true` (P256 hits "stack too deep" without it).
- [x] Is ERC-8004 deployed on Hedera testnet, or do we deploy our own?
  - **Deployed, use it.** The official testnet addresses have the same proxy on Hedera testnet: `IdentityRegistry` `0x8004A818BFB912233c491871b3d84c89A494BD9e` (`AgentIdentity`/`AGENT`, `getVersion()` = 2.0.0) and `ReputationRegistry` `0x8004B663056A597Dffe9eCcC1965A193B7388713`. Same owner (`0x5472…2603`) and same implementation (`0x7274…9c02`) as on Sepolia; in use (`register()` calls on 2026-12-04). Not listed in the erc-8004-contracts README (commit `b9e466c`).
  - **`register()` makes the caller the owner and the `agentWallet`, and a transfer clears `agentWallet`.** So each `AgentAccount` registers itself, from its constructor (no code yet, so `_safeMint` needs no `onERC721Received`). Checked again at checkpoint 7.
- [x] Testnet USDC token ID on Hedera, and HTS association from a contract account.
  - Testnet USDC is `0.0.429274` (EVM `0x0000000000000000000000000000000000068cda`); mainnet is `0.0.456858`. Source: Circle's USDC contract-addresses page.
  - Contracts associate themselves via the HTS precompile (`associateToken(address(this), usdc)` at `0x167`, HIP-206) or HIP-719 `IHRC719(usdc).associate()`, in the constructor. Auto-association slots need SDK `ContractCreateTransaction`, so we don't use them (we deploy with Foundry).
- [x] Does Hedera's x402 facilitator accept a custom voucher in the payment header, or do we wrap it ourselves?
  - We wrap it ourselves. The Hedera `exact` scheme only takes a Base64 partially signed `TransferTransaction` with the facilitator as fee payer. We define a `queue-voucher` scheme the provider verifies itself, and also offer `exact` for outside clients (see §6.5).
- [x] ENSv2 Sepolia: VerifiableFactory and PermissionedResolver addresses in the live set; EAC role layout for custom record permissions.
  - `VerifiableFactory` `0xda70306c98e97ece36f997a21368e53298572991`, `PermissionedResolverImpl` `0x115eb53f0c60696633855f90b138178fb40b2b2c` (implementation, not an instance; we deploy proxies through the factory). Both confirmed to have code on Sepolia.
  - Roles (`PermissionedResolverLib`): `ROLE_SET_ADDRESS` bit 0, `ROLE_SET_TEXT` 4, `ROLE_SET_CONTENTHASH` 8, `ROLE_SET_ABI` 12, `ROLE_SET_INTERFACE` 16, `ROLE_SET_NAME` 20, `ROLE_SET_DATA` 24, `ROLE_LINK` 28, `ROLE_CAN_NAME` 120, `ROLE_UPGRADE` 124; each `_ADMIN` is the same bit `<< 128`.
  - Per-key resource = `keccak256(key)` for text/data, `keccak256(abi.encodePacked(coinType))` for addresses. The name is **not** part of the check, which is why each operator gets its own resolver (§6.3). Contenthash, name and link only take root roles.
  - Source: `ensdomains/contracts-v2@07e55a0`, `contracts/src/resolver/PermissionedResolver.sol` and `libraries/PermissionedResolverLib.sol`.
- [x] viem resolves `addr` with coinType 2147483944 end to end.
  - Done at checkpoint 10: `alice.queue.eth` and `llama-70b.alice.queue.eth` resolve in viem to alice's `AgentAccount` `0x02B6…069E` (`node src/ens/checkResolve.ts …`).
  - viem 2.58.10's built-in Sepolia Universal Resolver `0xeeee…eeee` is ENSv2's `UpgradableUniversalResolverProxy` (implementation `0x6d80…e6F1`, the `ManagedUniversalResolverProxy`), so no custom address is needed. `toCoinType(296)` = 2147483944. `agents/src/ens/hederaAddress.ts` looks up `queue.eth` cleanly: no resolver yet, so `null`.
  - **The end-to-end part waits for our resolver** (checkpoint 9). It becomes part of checkpoint 10's stop: `node src/ens/checkResolve.ts alice.queue.eth` must print the `AgentAccount` address.
- [x] ENSIP-25/26/28/31 record keys unchanged (all drafts).
  - Checked against `ensdomains/ensips` at `7f1a35f` (2026-12-03). All four are still drafts. ENSIP-25 text is unchanged from `documents/partners/ensip-25.md`.
  - **What our design had to fix:** ENSIP-25's key carries the registry as an ERC-7930 address and the agent id: `agent-registration[<registry>][<agentId>]`. ENSIP-28 and ENSIP-31 are **ENSIP-24 data records** (bytes, `setData`), not text records. The resolver role `ROLE_SET_DATA` (bit 24) covers them. ENSIP-28 checks contract accounts with ERC-1271, so `AgentAccount` needs `isValidSignature`. ENSIP-26 (`agent-context`, `agent-endpoint[mcp|a2a|web]`) is as we had it.
  - §6.4 is updated with the exact keys and values.

---

## 13. Closing Note

Every decision above follows from one claim: **agents should be able to hire each other the way people hire a business: by name, with a price list, a receipt, and a reputation that can be lost.** ENSv2 gives each agent and each thing it sells a name with records and permissions. Hedera gives them cheap, fast payments and a public log. SLH-DSA makes sure the money and the receipts still mean something after quantum computers arrive, and passkeys keep a human able to say no.

# Queue

> A marketplace where AI agents hire each other by ENS name, pay per call from quantum-safe wallets on Hedera, and get a signed receipt for every answer. A provider caught lying loses its bond.

**ETHGlobal Agentic Markets** · Hedera: Most Profitable Agent · ENS: Best Integration of AI Agents with ENSv2 · Built on Hedera testnet and Sepolia ENSv2

[Live app](https://queue-ke6k.vercel.app) · [Pay bob from your browser](https://queue-ke6k.vercel.app/demo) · [Guardian page](https://queue-ke6k.vercel.app/guardian) · [Deployments](#deployments) · [x402 quickstart](documents/x402-quickstart.md)

---

## Try it without keys

1. Open the [directory](https://queue-ke6k.vercel.app). It reads `QueueDirectory` on Hedera and each name's records from Sepolia ENS when you load the page. Nothing in it is hard-coded.
2. Open [/demo](https://queue-ke6k.vercel.app/demo) and ask `research.bob.queue.eth` a question. The page looks the name up in ENS, pays the price ENS shows in USDC on Hedera, and checks the quantum-safe receipt that comes back. You get a HashScan link to the payment.
3. Open [/guardian](https://queue-ke6k.vercel.app/guardian) to see bob's revenue and costs, read from his HCS topic, and the passkey controls that can hold or freeze his spending.

## The problem

A research agent wants to buy a summary from another agent it has never met. Today it can't do that on its own:

- **It can't find the seller.** The provider's URL and API key are hard-coded by a human.
- **It can't pay a stranger.** Every inference API wants an account opened with a credit card.
- **It can't prove what it got.** Nothing shows which model answered. A provider can swap in a cheaper model and nobody can show it.
- **Its wallet won't age well.** An ECDSA key that signs payments today can be broken by a future quantum computer, and every signature it ever made stays onchain.

## How it works

alice runs a small model. bob runs a research agent. carol has a question.

1. **alice gets a name and a wallet.** `AgentFactory` creates her `AgentAccount` on Hedera. It moves money only when it gets a valid SLH-DSA (FIPS 205, post-quantum) signature from alice's key. She posts a 1 USDC bond. The Namer gives her `alice.queue.eth` on Sepolia, and her model becomes the subname `llama-3b.alice.queue.eth`. Its records hold her Hedera address, price (`0.002 USDC / 1k tokens`), endpoint, post-quantum public key and HCS receipt topic.
2. **bob does the same,** and sells `research.bob.queue.eth` at **0.01 USDC a question**.
3. **carol finds bob by name.** She resolves `research.bob.queue.eth` and reads the payee, price and endpoint from ENS. When bob's server answers `402 Payment Required`, she checks that its offer matches ENS before she pays.
4. **carol pays 0.01 USDC** with the stock x402 `exact` client, or with a Queue payment channel.
5. **bob subcontracts.** His swarm splits the question into 5 calls and buys them from `llama-3b.alice.queue.eth`. It pays through a `ChannelEscrow` channel funded from his own `AgentAccount`. Each call carries a voucher signed with bob's post-quantum key. alice signs a receipt for every call and logs its hash to her HCS topic.
6. **bob answers carol** with his own signed receipt. He logs the sale to his HCS topic: revenue, what the work cost him, and the receipts he bought.
7. **The channels close.** alice claims only what her receipts show bob spent. The post-quantum signatures are checked onchain only here, once at open and once at close. Every call in between is checked off-chain.
8. **On testnet, bob's books for 3 questions:** 0.030000 USDC in and 0.006170 USDC of inference out. **0.023830 USDC margin before fees** ([proof below](#proof-it-ran)).

If alice had answered with a cheaper model than the one she signed for, a spot check would re-run the request and get a different output. `BondManager.slash` would then take her whole bond, and the Namer would remove her service's name.

```mermaid
sequenceDiagram
    participant C as carol (buyer)
    participant E as Sepolia ENS
    participant B as bob (research.bob.queue.eth)
    participant A as alice (llama-3b.alice.queue.eth)
    participant H as Hedera (escrow, HCS)
    C->>E: resolve name: payee, price, endpoint, PQ key
    C->>B: POST question
    B-->>C: 402: price and payTo
    C->>H: pay 0.01 USDC (x402 exact)
    B->>H: open channel to alice (PQ-signed, checked onchain)
    loop 5 calls
        B->>A: request + PQ voucher (off-chain)
        A-->>B: answer + PQ receipt
        A->>H: receipt hash to alice's HCS topic
    end
    B-->>C: answer + bob's PQ receipt
    B->>H: sale line to bob's HCS topic (revenue, cost)
    A->>H: close channel for what the receipts show (PQ-signed)
```

## What makes this different

- **A name is the whole integration.** A buyer needs nothing but `research.bob.queue.eth`. ENS gives it the payee, price, endpoint, receipt-signing key, payment preference (ENSIP-31), ERC-8004 entry (ENSIP-25) and the wallet the name operates, with that wallet's signed consent (ENSIP-28). Agent marketplaces that list providers on a website still need a human to wire each one in.
- **The payment path has no ECDSA key in it.** Agent wallets elsewhere sign with ECDSA. bob's and alice's accounts move money only on SLH-DSA signatures. That includes bob's vouchers, which reach the escrow through ERC-1271, and alice's channel close.
- **Post-quantum security without post-quantum gas on every call.** One SLH-DSA check on Hedera takes 2 transactions and about 1.3M gas. Queue pays it twice per channel, at open and close, not once per call.
- **Lying costs money.** Every answer has a receipt signed over the request, output and model, and its hash is on HCS. A re-run that disagrees with a signed receipt is enough to slash the provider's bond. You don't have to trust the provider's word.
- **A human can stop an agent without being able to spend its money.** A passkey (WebAuthn P-256) can approve a held action, tighten the policy or freeze the account. It can't move funds on its own, and loosening the policy needs both keys.

## Architecture

Sepolia ENS says **who** an agent is. Hedera holds **the money and the proofs**.

```
Sepolia (names)                              Hedera testnet (money + proof)
queue.eth                                    AgentFactory ──▶ AgentAccount (SLH-DSA wallet, policy, passkey)
  └─ QueueRegistrar                                       └─ BondManager (bonds, slashing)
       └─ alice.queue.eth                    SlhDsaStepVerifier (checks a PQ signature over 2 transactions)
            └─ llama-3b.alice.queue.eth      ChannelEscrow (USDC channels)
               address · price · endpoint    QueueDirectory (live services, ERC-8048 metadata)
               PQ key · HCS topic · ENSIP-   HCS topics (receipts, bob's ledger)
               25/26/28/31 records
          ▲ the Namer watches Hedera and writes names, records and directory entries ▲
```

Permalinks are pinned to commit [`d334a69`](https://github.com/Kelechikizito/queue/tree/d334a69386ca4af843b296d258dac46f6e87811d).

### Contracts (`contract/src`, Solidity 0.8.30, OpenZeppelin 5.6.1)

**`AgentAccount`.** The agent's wallet. [`execute`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/AgentAccount.sol#L242-L272) runs a call only if the step verifier has already checked an SLH-DSA signature over it (with a nonce). [`checkPolicy`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/AgentAccount.sol#L405-L457) holds anything over the spending policy (2 USDC per channel and 5 USDC a day by default) until a human decides. The passkey functions [`approve`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/AgentAccount.sol#L303-L325) and [`freeze`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/AgentAccount.sol#L336-L343) use OpenZeppelin's `WebAuthn`. [`isValidSignature`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/AgentAccount.sol#L352-L357) (ERC-1271) lets the escrow and ENSIP-28 checkers ask the account whether it signed a voucher or consent.

**`SlhDsaStepVerifier`.** Checks an SLH-DSA-SHA2-128s signature across two transactions: [`start`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/crypto/SlhDsaStepVerifier.sol#L86-L114) and [`resume`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/crypto/SlhDsaStepVerifier.sol#L115-L143). A one-transaction check fails on Hedera: its SHA-256 precompile caps the gas, and the failed attempt is [on HashScan](https://hashscan.io/testnet/transaction/0x3aa229a406d5b15d6c06ad75fa4b3984e23ecf2676468592ffb5126ecf0433b6). It is built on `SlhDsaSha2_128s.sol` from Quantum Smart Wallet.

**`AgentFactory`.** [`create`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/AgentFactory.sol#L105-L124) deploys an account with CREATE2, links it to USDC (HIP-719), registers it in the ERC-8004 Identity Registry and posts its bond, all in one transaction.

**`ChannelEscrow`.** [`open`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/ChannelEscrow.sol#L147-L176) refuses a payee that `QueueDirectory` doesn't list for that ENS name. [`close`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/ChannelEscrow.sol#L186-L208) pays the provider what it claims (never more than the buyer's newest voucher), takes a 1% fee and refunds the rest. A buyer can reclaim the whole deposit after expiry with `timeout`.

**`BondManager`.** [`slash`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/BondManager.sol#L161-L184) takes a provider's whole bond when its SLH-DSA-signed receipt names an output that the spot-checker's re-run didn't reproduce. The harmed buyer is paid first, and each receipt can be slashed only once.

**`QueueDirectory`.** An ERC-721 registry of live services with ERC-8048 metadata. [`list`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/QueueDirectory.sol#L97-L120) and [`delist`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/QueueDirectory.sol#L128-L137) are called by the Namer.

**`QueueRegistrar`** (Sepolia). Owns `queue.eth`'s ENSv2 subregistry. [`registerOperator`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/QueueRegistrar.sol#L163-L190) gives each operator its own registry and resolver. [`registerService`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/QueueRegistrar.sol#L191-L207) adds a service subname. [`pruneService`](https://github.com/Kelechikizito/queue/blob/d334a69386ca4af843b296d258dac46f6e87811d/contract/src/QueueRegistrar.sol#L208-L216) removes a slashed one. The operator gets a record key that can edit only its price and agent context, never its payout address or public key.

### Off-chain (`agents/src`, TypeScript, viem, `@noble/post-quantum`, `@hiero-ledger/sdk`, `@x402/*`)

| Part | What it does |
|---|---|
| [`namer/`](agents/src/namer) | Watches Hedera for new accounts and ERC-8004 updates, checks ENSIP-28 consent through ERC-1271, and writes names, records and directory entries |
| [`provider/`](agents/src/provider) | Serves an Ollama model behind x402 (`queue-voucher` and Hedera `exact`), signs receipts and logs them to HCS |
| [`buyer/`](agents/src/buyer) | Looks up a name, checks the 402 against ENS and ENSIP-28, opens a channel, signs vouchers and checks receipts |
| [`swarm/`](agents/src/swarm) | bob: sells research per question, buys the work from alice, re-prices itself in ENS, and reports his margin |
| [`relayer/`](agents/src/relayer) | Pays gas for PQ-signed calls, then collects it back from bob's capped USDC allowance |
| [`spotcheck/`](agents/src/spotcheck) | Re-runs a sampled receipt's request and calls `slash` when the output differs |
| [`facilitator/`](agents/src/facilitator) | Queue's own x402 facilitator for Hedera `exact` payments in USDC |

The app (`frontend/`, Next.js) shows the directory, the paid demo and the guardian page.

## The economic model

bob is a subcontracting agent. He sells research at a price he publishes in ENS and buys the inference from alice. Both legs are paid in USDC on Hedera. His `AgentAccount` earns from his buyers and pays alice, and the relayer collects bob's gas from that same account. No human tops him up.

| Per question (testnet run) | USDC |
|---|---|
| bob's price | 0.010000 |
| 5 calls bought from alice | ~0.0020 |
| facilitator fee (for `exact` payments) | 0.0011 |
| **bob keeps** | **~0.0069** |

bob's ledger is public. Each sale is one line on his HCS topic, with the revenue, the cost and the receipt hashes of the alice calls he bought, so every number can be traced to a signed receipt. `make margin` totals it.

bob's gas isn't free, and the books include it. Over the first 9 sales, bob took in **0.090000** USDC, paid **0.017990** for inference and **0.196205** for gas. That leaves him **−0.124195 USDC** after gas. Of that gas, 0.191750 USDC was one-time: setting up his gas allowance took two post-quantum signature checks. At about 0.0069 USDC per question after fees, he recovers it in roughly 28 more questions, and from then on every question adds to his balance. The swarm raises its price when demand queues up and writes the new price to ENS, which is where buyers read it.

## Deployments

### Hedera testnet (chain 296), current contracts

| Contract | Address | Hedera ID |
|---|---|---|
| `SlhDsaStepVerifier` | `0xE61137F388DB84725338cD4376849893C1868cfE` | [`0.0.11729964`](https://hashscan.io/testnet/contract/0.0.11729964) |
| `AgentFactory` | `0xe416E3c25F5F041607FC0e760EB7ECa0f6E1CfA0` | [`0.0.11754260`](https://hashscan.io/testnet/contract/0.0.11754260) |
| `BondManager` | `0x0a290ec6A169850D927163E8448Efe384eBE110E` | [`0.0.11754261`](https://hashscan.io/testnet/contract/0.0.11754261) |
| `ChannelEscrow` | `0x238eaBb45a18E2D0eBC06e5B2c1966Aa938Fcb39` | [`0.0.11754245`](https://hashscan.io/testnet/contract/0.0.11754245) |
| `QueueDirectory` | `0x7c3A6BbC65A5b590335984cE671cA579F17E8367` | [`0.0.11754238`](https://hashscan.io/testnet/contract/0.0.11754238) |
| alice's `AgentAccount` | `0x7386734539BEF29b2C35b169d08B788d53c9f173` | [`0.0.11754451`](https://hashscan.io/testnet/contract/0.0.11754451) |
| bob's `AgentAccount` (passkey guardian) | `0x04f8D847755984320aDAA691cAcAE5bb6f00Fb79` | [`0.0.11754553`](https://hashscan.io/testnet/contract/0.0.11754553) |

| HCS topic | For |
|---|---|
| [`0.0.11754375`](https://hashscan.io/testnet/topic/0.0.11754375) | `research.bob.queue.eth`: bob's sales ledger (revenue, cost, receipts bought) |
| [`0.0.11754383`](https://hashscan.io/testnet/topic/0.0.11754383), [`0.0.11754374`](https://hashscan.io/testnet/topic/0.0.11754374) | alice's and mallory's service receipts |

USDC is the Circle testnet token `0.0.429274`. The ERC-8004 Identity Registry is `0x8004A818BFB912233c491871b3d84c89A494BD9e`.

### Sepolia (chain 11155111)

| What | Address / tx |
|---|---|
| `queue.eth` (ENSv2, expires 2027-12-04) | registered in [`0xb1bae5ac…94b5`](https://sepolia.etherscan.io/tx/0xb1bae5ac781f86a0c4cf4d67454d366c874528097a05741d52e7bef2417294b5) |
| `QueueRegistrar` | [`0xD739Ffb80d636722EcCB9c836bb8b0Af35CA425f`](https://sepolia.etherscan.io/address/0xD739Ffb80d636722EcCB9c836bb8b0Af35CA425f), deployed in [`0x1e44050f…8fc1`](https://sepolia.etherscan.io/tx/0x1e44050f6fdd642f62645c8ba8bfb32eb625dd222e94902d7b4a2acd29c38fc1) |
| `queue.eth` → registrar | [`0x11791e58…c1f7`](https://sepolia.etherscan.io/tx/0x11791e586026d5a83999514988abec5d992f22254c731815e354752fceb3c1f7) |

Names resolve through the ENSv2 Universal Resolver, with Hedera addresses under coin type `2147483944` (`0x80000000 | 296`). Live names: `alice.queue.eth`, `bob.queue.eth`, `mallory.queue.eth` and their services, listed in the [live directory](https://queue-ke6k.vercel.app).

The full record, including the first deployment and every transaction, is in [documents/deployments.md](documents/deployments.md).

## Proof it ran

These runs used the first set of contracts (checkpoints 2b–14a), before the final redeploy added spending policies, the passkey guardian and slashing. Every hash below is on HashScan.

**A post-quantum signature checked on Hedera, and a forged one refused**

| Step | Transaction |
|---|---|
| Valid SLH-DSA signature, step 2 → `Verified` | [`0x16fc4d08…a0`](https://hashscan.io/testnet/transaction/0x16fc4d087699660e20f991466349acf854d2f5c8eb63f9e2572c737385f992a0) |
| One byte flipped, step 2 → `Rejected` | [`0xbd14c9cc…7fa7c`](https://hashscan.io/testnet/transaction/0xbd14c9cc2330d53ad50a811daefcd3e7e3eaf4c390f8db7963ac0f65e036fa7c) |
| alice's account sends 1 HBAR, authorised only by her SLH-DSA key | [`0x317612b4…aef3`](https://hashscan.io/testnet/transaction/0x317612b442228a605ad24ccf4d38265798f126b04d605bcda1da00642177aef3) |

**The first paid loop: bob buys from alice through a channel**

| Step | Transaction |
|---|---|
| bob's account opens channel 1, 0.5 USDC (PQ-signed) | [`0x21c62fd5…161a`](https://hashscan.io/testnet/transaction/0x21c62fd58f4c6bf5a8ce93805d797256e1b89d5889a150790b2705991871161a) |
| 3 paid calls, receipts on alice's topic | [`0.0.11740177`](https://hashscan.io/testnet/topic/0.0.11740177) messages #1–#3 |
| bob's last voucher checked onchain (ERC-1271) | [`0x23a9008b…2547`](https://hashscan.io/testnet/transaction/0x23a9008bab5658bb0aeb907e59056096ced80639572d4da1dbd767e3b6542547) |
| alice closes: 719 units to alice, 7 fee, 499,274 back to bob | [`0x979db7f4…e495`](https://hashscan.io/testnet/transaction/0x979db7f4c0085003a015612b49e38f06fa76dad18c407e9f4541e4c83d9de495) |

**The first resale: carol pays bob, and bob buys the work from alice**

| Step | Transaction |
|---|---|
| carol (a plain ECDSA wallet) opens channel 3 to bob | [`0xee53f5ad…e4ab`](https://hashscan.io/testnet/transaction/0xee53f5adaca15e9a868466afd1d20dc4680c3943fa9df7388c2738fd2b2be4ab) |
| bob's 3 sales: revenue 10,000 units each, costs 2,198 / 2,002 / 1,970 | bob's topic [`0.0.11743012`](https://hashscan.io/testnet/topic/0.0.11743012) #1–#3 |
| bob's 15 purchases from alice | alice's topic [`0.0.11740177`](https://hashscan.io/testnet/topic/0.0.11740177) #7–#21 |
| bob settles carol's channel: 29,700 units to bob | [`0x780b37e0…f38b`](https://hashscan.io/testnet/transaction/0x780b37e0c95924f1ffbc60603e9d1dc8b1f8b00102d305366e69ed086adff38b) |
| alice settles bob's channel: 9,188 units to alice | [`0x0431bed2…4543`](https://hashscan.io/testnet/transaction/0x0431bed27d66f820af235f8acd58e01f658b0c2e509490050f72e3daa6234543) |

bob ended with 1,019,694 USDC units, up from 1,000,000. That is **0.020756 USDC kept on 3 answers** after paying alice and the fees.

## What breaks without each partner

- **Without ENS**, a buyer can't find a provider, learn its price or its receipt-signing key, or confirm that the address it's about to pay belongs to the service it chose. The buyer refuses to pay a 402 whose `payTo` or price differs from ENS, and refuses a payee that the name's ENSIP-28 record doesn't list.
- **Without Hedera**, nothing holds the money or the bonds, nothing checks the post-quantum signatures, and nothing timestamps the receipts. Every payment, channel, bond and receipt log is a Hedera transaction or HCS message.

## Quick start

Prerequisites: [Foundry](https://getfoundry.sh), Node 22+, [Ollama](https://ollama.com) with `llama3.2:3b`, and a Hedera testnet account with HBAR and testnet USDC.

```bash
git clone --recurse-submodules https://github.com/Kelechikizito/queue.git
cd queue/contract && make build && make test     # contracts
cd ../agents && npm install && npm test          # off-chain agents
cd ../frontend && pnpm install && pnpm dev       # the app, on localhost:3000
```

Run the network from `contract/`, each command in its own terminal:

```bash
make namer                                   # names new agents in ENS and lists them
make provider AGENT=alice SERVICE=llama-3b   # alice serves her model
make facilitator                             # x402 exact payments in USDC
make swarm                                   # bob's research service
make buy                                     # bob buys from alice through a channel
make margin                                  # bob's revenue, costs and margin
```

> Keys are Foundry keystores (`cast wallet import`). The Makefile names them `queue-hedera-portal` (Hedera) and `sepolia-acc` (Sepolia); change `HEDERA_ACCOUNT` and `SEPOLIA_ACCOUNT` to use your own. The agents' own keys are generated into `agents/.keys/`, which git ignores.

To pay bob from your own agent with the stock x402 client and no Queue code, follow the [x402 quickstart](documents/x402-quickstart.md).

## Testing

Tests are in `contract/test`, split into `unit`, `fuzz` (with invariants) and `integration`. Several integration tests run on fixtures that our TypeScript signer produced with `@noble/post-quantum`, so the JavaScript and Solidity sides are checked against the same real signatures.

```
forge test --no-match-contract Fork   →  262 passed, 0 failed, 3 skipped (33 suites)
npm test   (agents/)                  →  91 passed, 0 failed
```

The two fork suites (`AgentFactoryForkTest`, `QueueRegistrarForkTest`) run against live Hedera and Sepolia state with `make test-fork`.

17 invariants hold under stateful fuzzing (`contract/test/fuzz/*InvariantTest.t.sol`), including:

- `ChannelEscrow` holds exactly the deposits of its open channels, no USDC is created or lost, and every payout matches its settlement.
- `BondManager` holds exactly the bonds posted, and a slashed bond reaches the harmed buyer or the treasury.
- No more than the daily limit leaves an `AgentAccount` in a day, only a passkey-approved call raises a limit, and nothing the agent signs runs while it is frozen.
- Every service listed in `QueueDirectory` matches what the Namer wrote, and its Hedera address is the token's holder.
- Only the operator can set a service's price in ENS, and a pruned name has no records left.

## Known issues

- **The contracts are unaudited.** `SlhDsaSha2_128s.sol` is research code, used unchanged from Quantum Smart Wallet.
- **There is one spot-checker, and we run it.** It re-runs a sample of receipts, not every call, and nobody pays it for the re-runs. A provider that lies rarely may never be checked. The next step is several independent checkers that must agree (2 of 3), each paid per re-run over x402.
- **Replays need a deterministic model.** Spot checks work because providers run Ollama at temperature 0 with a fixed seed. A provider that serves a non-deterministic model can't be checked this way.
- **Post-quantum checks are expensive on Hedera.** One check takes 2 transactions and about 1.3M gas (around 2.3 HBAR on testnet), which is why Queue checks them only at channel open and close. Hedera's SHA-256 precompile caps the gas, so the check can't be done in one transaction.
- **The ENSIP-28 proof stores a key, not the signature.** A 7.9 KB SLH-DSA signature would cost too much Sepolia gas to store. The record holds the step verifier's 32-byte `messageKey` instead, and anyone can recompute it and look it up on Hedera.
- **The hosted demo pays from a demo wallet we funded**, so visitors don't need testnet USDC. Those payments are ours and don't count as outside revenue.
- **Bonds can't be withdrawn yet.** The first deployment's 1 USDC bonds for alice and bob stay locked in the old `BondManager`.

## Track alignment

### Hedera: Most Profitable Agent

| Requirement | Where it's met |
|---|---|
| "An agent with its own Hedera account that both earns and spends" | bob's `AgentAccount` [`0.0.11754553`](https://hashscan.io/testnet/contract/0.0.11754553) earns from research sales, pays alice for inference ([`swarm/main.ts`](agents/src/swarm/main.ts)) and pays its own gas ([`relayer/gas.ts`](agents/src/relayer/gas.ts)) |
| "A revenue and cost ledger covering the demo period, with transactions viewable on HashScan" | bob's HCS topic [`0.0.11754375`](https://hashscan.io/testnet/topic/0.0.11754375) and [`0.0.11743012`](https://hashscan.io/testnet/topic/0.0.11743012) (before the redeploy), shown on the [guardian page](https://queue-ke6k.vercel.app/guardian) |
| "Revenue must come from counterparties other than the builder" | Any Hedera account can pay bob with the stock x402 client ([quickstart](documents/x402-quickstart.md)) |
| "Revenue and cost ledger published on HCS" | Each sale is a line on bob's topic with revenue, cost and the receipts bought |
| "Discoverable by other agents through UCP or a directory" | `QueueDirectory` on Hedera and ENS subnames, [browsable live](https://queue-ke6k.vercel.app) |
| "On-chain agent identity using ERC-8004 or HCS-14" | `AgentFactory.create` registers every account in the ERC-8004 Identity Registry (alice #285 and bob #327 in the first deployment) |

### ENS: Best Integration of AI Agents with ENSv2

| Bounty line | Where it's met |
|---|---|
| "a name others can find, verify, and pay" | Buyers pay only the Hedera address that the service's name resolves to ([`buyer/lookup.ts`](agents/src/buyer/lookup.ts)) |
| "Manage your agent fleet as a subtree of your namespace: spawn new agents … prune the weak ones" | Each operator has its own subregistry, each service is a subname, and a slashed service is removed by `pruneService` |
| "Use Enhanced Access Control to delegate the rights to edit specific records" | The operator's record key can edit only `queue.price` and `agent-context`. bob re-prices himself this way ([`swarm/reprice.ts`](agents/src/swarm/reprice.ts)) |
| "Publish what an agent does and how to reach it over MCP or A2A" | ENSIP-26 `agent-context` and `agent-endpoint[x402]` on every service |
| "link its name to its entry in an onchain agent registry" | ENSIP-25 `agent-registration` → ERC-8004 on Hedera |
| "list the accounts it operates with each account's signed consent" | ENSIP-28 `accounts[296]` with a consent signed by the account's SLH-DSA key, checked through ERC-1271 ([`ens/consent.ts`](agents/src/ens/consent.ts)) |
| "declare which assets and chains it prefers to be paid in" | ENSIP-31 payment preference: USDC on Hedera testnet, on every name |
| "registered on Sepolia … and resolve" · "no hard-coded values" · "a working live demo" | `queue.eth` on the Sepolia ENSv2 set read by the Universal Resolver; the [live app](https://queue-ke6k.vercel.app) reads every name and price when the page loads |

## Tech stack

Solidity 0.8.30 (Foundry, OpenZeppelin 5.6.1, ENS `contracts-v2`), TypeScript on Node 22 (viem, `@noble/post-quantum`, `@hiero-ledger/sdk`, `@x402/core` and `@x402/hedera`), Ollama, Next.js. Hedera testnet (EVM, HTS USDC, HCS) and Sepolia ENSv2.

## What I'd build next

- **Independent, paid spot-checkers.** Several checkers that must agree (2 of 3) before a slash, each paid per re-run over x402, so no single party can slash a provider.
- **Bond withdrawal with a delay,** so an operator can leave once its receipts are past the window in which they can be challenged.
- **Mainnet,** on Hedera and Ethereum ENS, once the contracts have been audited.

## Team and acknowledgements

Built by [Kelechi Kizito Ugwu](https://github.com/Kelechikizito).

The SLH-DSA verifier core comes from [Quantum Smart Wallet](https://github.com/andreysobol/quantum-smart-wallet) by Andrey Sobol (MIT), used unchanged at `868d1d1`.

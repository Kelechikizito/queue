# Checkpoint 14a: bob's research swarm earns a margin

Goes with [build-plan.md](../build-plan.md) Checkpoint 14 (first half; 14b is outside x402 payments, re-pricing,
member subnames and the Discord post).

**Goal.** bob runs a business. He sells answers at `research.bob.queue.eth` for a flat 0.01 USDC a question, buys
the work from alice's model, and keeps the difference. carol, a buyer with an ordinary wallet, pays him.

---

## 1. Understand first: three agents, two channels

```
carol (plain wallet, ECDSA)        bob (AgentAccount, SLH-DSA)              alice (AgentAccount, SLH-DSA)
  research.bob.queue.eth ──────▶   research swarm (port 4022)  ──────▶     llama-3b model (port 4021)
  channel A: carol → bob             channel B: bob → alice
  pays 0.01 USDC / question          pays 0.002 USDC / 1k tokens
```

**One research question, inside bob's swarm:**

1. **plan:** bob asks alice to split the question into 2–3 sub-questions.
2. **notes:** bob asks alice each sub-question.
3. **write:** bob asks alice for the final answer, from the notes.

That's 4–5 paid calls to alice, each with a receipt alice signed and bob checked. They cost bob roughly 0.002–0.003
USDC. carol pays 0.01, so bob keeps ~0.007.

**Why carol has a plain wallet.** Most agents from other teams will have an ordinary Ethereum-style wallet, not a
quantum-safe one. The escrow already accepts both (checkpoint 11); now the buyer client does too. carol signs her
vouchers with ECDSA and pays her own gas. She's the first "outside-style" buyer.

**Per-call pricing.** A model is priced per token. A swarm's work isn't one model's tokens, so its price is per
call: `0.01 USDC / call`. Then the hold and the charge are both the price.

## 2. What bob proves, and where

| Fact | Evidence |
|---|---|
| carol paid bob | bob's receipts in carol's tab; channel A settles on HashScan |
| bob paid alice for the work | alice's receipts on her HCS topic, opened from bob's channel B |
| each sale's cost and margin | one line per sale on **bob's** HCS topic: `revenue`, `cost`, and the digests of alice's receipts it bought (`bought`) |
| the swarm's recipe | `modelHash` in bob's receipts = hash of the swarm version, its members and prompts |

Anyone can match a sale on bob's topic to the alice receipts it lists. That's the earning-and-spending evidence for
Hedera's "Most Profitable Agent" bounty.

## 3. What was written

| File | What |
|---|---|
| `agents/src/swarm/research.ts` | the swarm: plan → notes → write; the HCS sale line |
| `agents/src/swarm/main.ts` | starts bob's research server; buys from alice through bob's own AgentAccount |
| `agents/src/swarm/margin.ts` | sales, costs and margin, from `.keys/swarm-research.json` |
| `agents/src/provider/price.ts` | prices per 1k tokens **or per call** |
| `agents/src/provider/main.ts` | split into `loadService` / `hcsPublisher` / `serve`, so the swarm reuses the server |
| `agents/src/buyer/open.ts` | a buyer is an AgentAccount (PQ, relayer pays) **or a plain wallet** (pays its own gas); `ensureChannel` reuses or opens |
| `agents/src/buyer/tab.ts` | vouchers signed by SLH-DSA **or ECDSA** |
| `agents/src/buyer/wallet.ts` | makes carol's wallet and links USDC to it |
| `agents/registrations/bob.json` | adds `research` |
| The 402 | now says `price: "0.002 USDC / 1k tokens"` (the ENS text) instead of a number. **Restart alice's provider.** |

## 4. Decisions

| Decision | Why |
|---|---|
| **Flat price per question** | carol knows the cost up front. bob carries the risk of a long answer, and his margin pays for it. |
| **One member (alice) for every role, for now** | It's the only live model. The swarm hash names its members, so adding one later changes it visibly. |
| **One job at a time** | bob's channel to alice is a running total, so calls on it must go in order. Fine at demo scale. |
| **bob's AgentAccount is both payee and payer** | Money in from carol and money out to alice sit in the same wallet, so the margin is visible in one place. |
| **The swarm reuses bob's open channel to alice** | Channel 2 from checkpoint 13 (0.5 USDC, open until 2026-12-06 07:56 UTC) is reused, so starting costs no gas today. |

**Known limits.**
- bob only learns his revenue when he closes carol's channel; until then it's vouchers.
- The question is the last user message; earlier messages are ignored.

## 5. Tests

`cd agents && npm test`: **53 pass** (5 new in `swarm/swarm.test.ts`, plus per-call pricing in `provider.test.ts`).

- the planner's list is read from anywhere in its answer, at most 3 items, falling back to the question itself
- a job is plan → one note per sub-question → write-up, and its cost is what the calls were charged
- **the whole chain in-process:** carol (ECDSA) pays bob's real server 0.01 USDC a question; bob's swarm buys 4 calls
  from alice's real server per question with PQ vouchers. Every alice receipt it bought was logged by alice, the
  cost is under the price, and the sale line fits one HCS message.

## 6. Your steps

Run them from `contract/`. Each prints something; paste it to me.

**a. bob's receipt topic** (the relayer pays about a cent)

```bash
make create-topic AGENT=bob SERVICE=research
```

Paste me the topic id. I'll put it in `bob.json` as research's `hcsTopic`.

**b. Publish research, then name it** (the relayer pays ~3 HBAR)

```bash
make publish-bob
make namer-once
cd ../agents && node src/ens/checkResolve.ts research.bob.queue.eth && cd ../contract
```

**c. carol's wallet**

```bash
make wallet BUYER=carol                       # prints carol's address
make fund-wallet WALLET=<carol's address>     # 20 HBAR from the deployer
make wallet BUYER=carol                       # links USDC
make send-usdc TO=<carol's address> AMOUNT=1000000
```

**d. Run it.** Use three terminals, with `ollama serve` running.

```bash
make provider                    # alice, on :4021 (restart it if it was running: the 402 changed)
make swarm                       # bob, on :4022
make buy-research                # carol asks 3 questions (~30 s each)
make margin
```

**e. Settle both channels**

```bash
make close-channel AGENT=bob SERVICE=research CHANNEL=<carol's channel>
make close-channel CHANNEL=2     # bob → alice: alice settles what bob bought
```

## 7. Verified at the stop

- [x] A swarm sale buys its work from alice, checks every receipt, and costs less than it earns (53 tests).
- [x] `research.bob.queue.eth` resolves to bob's account, listed in `QueueDirectory` as token #3, price `0.01 USDC / call`,
  HCS topic `0.0.11743012`, receipts signed by bob's key (matches his key file).
- [x] carol (plain wallet) opened channel 3 with her own transactions and paid bob for 3 answers; each receipt
  signed by bob (51–70 s an answer, 5 alice calls each).
- [x] bob's HCS topic shows 3 sales (#1–#3), each with revenue 10,000, its cost (2,198 / 2,002 / 1,970) and the 5
  alice receipts it bought; those 15 are on alice's topic (#7–#21). Margin 0.023830 USDC on 0.030000.
- [x] Both channels settled. Channel 3: bob 29,700, treasury 300, carol 470,000 back. Channel 2: alice 9,188, treasury
  92, bob 490,720 back. bob's wallet went from 1.000000 to **1.019694 USDC**, so he earned more than he spent across
  both checkpoints. Research alone: 0.029700 in, 0.008944 out, **0.020756 USDC kept**.
- Note: channel 2's voucher was 9,280 against 6,506 spent. The 2,774 between is the unused part of bob's last hold
  (the write-up call holds 400 tokens' worth). Smaller holds for the write-up would cut it; worth tuning in 14b.

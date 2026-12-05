# Checkpoint 14d: bob pays his own gas

Goes with [build-plan.md](../build-plan.md) Checkpoint 14d.

**Goal.** Hedera's bounty asks for an agent that "keeps running without you topping it up". Until now our relayer
paid HBAR for every transaction bob's account made, and our facilitator paid the fee of every `exact` sale. From
here bob pays both back, in USDC, from what he earns.

---

## 1. Understand first: what gas costs bob

Measured on the relayer's last 36 transactions (2026-12-05):

| | |
|---|---|
| one relayer transaction | ~1 HBAR (median 0.95) |
| one action by bob's account | 2–3 PQ check steps + `execute` ≈ **3 HBAR ≈ $0.13** |
| one `exact` settlement (facilitator) | 0.025 HBAR ≈ $0.001 |
| a sale | **no gas**: vouchers are off-chain, `exact` is settled by the facilitator |

So bob's gas comes from channels: opening one to alice, approving USDC, closing his buyers' channels. At $0.01 a
question that's only affordable if (1) paying back is cheap and (2) channels last long.

**Paying back cheaply.** If bob sent the relayer USDC himself, it would be another PQ-signed action: ~$0.13 to repay
debts that are often smaller. So bob does one PQ-signed action **once**: he approves the relayer for a capped USDC
allowance (2 USDC). After that the relayer **collects** what bob owes with an ordinary `transferFrom`: one ECDSA
transaction, ~0.05 HBAR, no PQ checks. The escrow already uses the same allowance mechanism on bob's account. The
cap bounds what the relayer could ever take, and bob can set it to 0 at any time. No contract change.

**What bob owes, exactly.** Every transaction the relayer sends for an account goes in a **gas meter**
(`.keys/gas-meter.jsonl`), priced the way Hedera bills it: gas used, but at least 80% of the gas limit, times the
effective gas price. The facilitator meters each settlement's fee against the service that was paid. Debts turn
into USDC at the network's own HBAR price (the mirror node's exchange rate, which Hedera's fees use too), rounded
up. Collecting costs gas too, and that goes on the next bill.

**Cheaper gas, found on the way.** The relayer padded every gas estimate by 1.5×. Hedera bills at least 80% of the
limit, so that paid ~20% for gas no call used. It's now 1.25×, which bills about what the call uses. bob's channel to
alice now lasts 7 days instead of 1, so one opening covers a week of questions.

**Where it shows.** Each collection is one line on bob's HCS topic, next to his sales:
`{ gas: { payer, hbar, usdc, txs, tx } }`. `make margin` shows gas paid back and still owed, and the margin after gas.

**What's not covered.** Gas before this checkpoint was setup cost and isn't billed to bob. The relayer now holds the
USDC it collects, and turning it back into HBAR is the operator's job, like any business that bills in one
currency and pays in another.

## 2. What was written

| File | What |
|---|---|
| `agents/src/relayer/meter.ts` | the meter: one line per transaction, Hedera's fee rule |
| `agents/src/relayer/relay.ts` | meters every PQ step and `execute`; gas padding 1.5× → 1.25× |
| `agents/src/provider/close.ts` | the PQ check of a buyer's voucher is metered to the payee |
| `agents/src/facilitator/main.ts` | meters each settlement's fee (from the mirror node) to the service paid |
| `agents/src/relayer/gas.ts` | what's owed, HBAR → USDC, collecting with `transferFrom`, the HCS line |
| `agents/src/relayer/allowGas.ts`, `linkUsdc.ts`, `collectGas.ts`, `gasPost.ts` | the allowance, linking USDC, collecting now |
| `agents/src/swarm/main.ts` | collects bob's gas every 10 min; 7-day channels to members |
| `agents/src/swarm/margin.ts` | gas paid, gas owed, margin after gas |
| `contract/Makefile` | `link-usdc-infra`, `gas-allowance`, `collect-gas` |

**Tests:** `npm test`, **75 pass** (4 new): Hedera's fee rule (the 80% floor, rounding up), HBAR → USDC at the
network rate, what's owed per payer after collections (other accounts' collections don't count), and the meter file
read back by other processes, skipping a half-written line.

## 3. Your steps

From `contract/`. The relayer has ~13 HBAR; step b spends ~3 of it, which is bob's first debt.

```bash
make link-usdc-infra          # a. relayer and facilitator can receive USDC (~0.05 HBAR each)
make gas-allowance            # b. bob approves the relayer for 2 USDC of gas (one PQ-signed call, ~3 HBAR)
```

c. Restart the facilitator, alice's provider and bob's swarm (Ctrl-C each, then `make facilitator`, `make provider`,
`make swarm`). The tunnel and Ollama stay as they are.

```bash
make buy-exact                # d. one sale: its settlement fee is metered to bob
make collect-gas MIN=0        # e. collect now instead of waiting 10 min and the 0.01 minimum
make margin                   # f. sales, inference, gas paid back, margin after gas
```

Paste me the output of e and f.

## 4. Verified at the stop

- [x] Fee rule, conversion and debts are right (tests).
- [x] bob's allowance to the relayer is set (2 PQ steps + `execute`: 1.760 + 1.026 + 1.547 = 4.333 HBAR).
- [x] `collect-gas` took that debt back: **0.191750 USDC** at 1 HBAR = $0.0443 (`0x5ead6511…`), logged on bob's
      topic. Collecting cost 0.076 HBAR (~$0.003), which is on the next bill.
- [x] `make margin`: 8 sales, revenue 0.080000, inference 0.016020, gas 0.191750: **−0.127770 USDC after gas**.
      The allowance is a one-time cost, about 20 questions of margin; ongoing gas is ~$0.001 per `exact` sale plus
      ~$0.003 per collection. bob gets back ahead with outside buyers.
- [x] The facilitator's fee for an `exact` sale is metered (0.0249 HBAR) and collected (0.001100 USDC,
      `0x7721ac59…`). After 9 sales: revenue 0.090000, inference 0.017990, gas 0.196205, **−0.124195 USDC**.
- Note: with `MIN=0`, collecting a 0.0011 USDC fee cost 0.0034 USDC of gas. The swarm's own collections wait for
  0.01 USDC per payer, so collecting never costs more than a third of the debt.

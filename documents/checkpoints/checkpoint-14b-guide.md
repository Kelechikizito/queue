# Checkpoint 14b: outside agents can pay, bob re-prices himself

Goes with [build-plan.md](../build-plan.md) Checkpoint 14 (second half; 14a was bob's swarm and carol's channel).
Member subnames were cut (build-plan.md, Scope).

**Goal.** Any agent from another team can pay bob with the x402 client it already has, from its own Hedera account,
and get an answer with a signed receipt. bob's price follows demand, and the new price is public in ENS before he
charges it. Then the quickstart goes in the hackathon Discord.

---

## 1. Understand first: two ways to pay

```
                         ┌── queue-voucher ──▶ ChannelEscrow channel, one voucher per few calls, one close  (Queue's client)
402 from bob's swarm ────┤
                         └── exact ─────────▶ one USDC transfer per call, settled by a facilitator         (any x402 client)
```

**`exact` is Hedera's standard x402 scheme** (`@x402/hedera`). The buyer signs a USDC transfer of exactly the price,
from its account to bob's account. It doesn't submit it. The provider passes it to a **facilitator**, which checks
it, adds its own signature as the fee payer, and submits it. The money goes straight from buyer to bob. The
facilitator only pays the fee, in HBAR.

**Our facilitator** (`agents/src/facilitator/main.ts`) runs on your machine, on `127.0.0.1:4020`. Its key
(`.keys/facilitator.json`) has its own Hedera account. No provider process reads that key. The package can take USDC
(`0.0.429274`), not only HBAR, so bob is paid in the same coin either way.

**bob's account by two names.** ENS and QueueDirectory list bob's AgentAccount by its EVM address (`0x1d0D…2bd7`).
`exact` pays a Hedera account id. The mirror node maps one to the other: `0.0.11741671`. The buyer checks that the id
in the 402 maps back to ENS's address before paying.

**Pay first, then work.** A signed Hedera transfer is only valid for 120 s, and a research answer takes 50–70 s plus
any queue. So the provider settles first and runs the work after. If the work then fails, the buyer has paid for
nothing. The provider logs `REFUND OWED` with the transaction, and the refund is manual for now.

**The receipt.** It's signed by bob's PQ key, the same as a voucher call, and its amount is what the call cost.
There's no channel, so its `channelId` is the keccak256 of the Hedera transaction id that paid. That way each payment
gets its own receipt. The first version used `0`, and a repeated question then got the very same receipt: the model
is deterministic, so two payments had one receipt. The HCS line adds `paid: { scheme, payer, tx }`.

**`exact` on a per-token model.** alice's provider offers `exact` too, but `exact` can't refund, so it charges the
call's **hold**: the most the call could cost. The voucher channel stays the cheaper way to buy a model.

## 2. bob re-prices himself

bob's record key (`.keys/bob-record.json`) may write three of his records: `queue.price`, `agent-context` and
`agent-endpoint[x402]`. QueueRegistrar granted it that at checkpoint 9, and it covers every name on bob's resolver.
No contract change was needed.

| When | Change |
|---|---|
| 2+ buyers waiting, or 10+ sales in the last hour, or recent work cost over 40% of the price | up one step |
| nobody waiting, ≤ 2 sales in the last hour, and the price unchanged for an hour | down one step (never into thin margins) |
| always | at most one change per 10 min; steps 0.01 → 0.015 → 0.02 → 0.03 USDC |

The order matters. Buyers compare the 402's price with ENS, so the swarm **writes ENS first** (Sepolia, about 15 s)
and only charges the new price once that transaction is mined. A buyer client that sees a price ENS doesn't show yet
reads ENS once more. If ENS now agrees, it pays the new price. Otherwise it refuses. Each change is one line on bob's
HCS topic, next to his sales. After a restart, the swarm starts from the price in ENS.

## 3. What was written

| File | What |
|---|---|
| `agents/src/provider/exact.ts` | `exact` terms for a call, and taking the payment (verify, then settle) |
| `agents/src/provider/server.ts` | the 402 offers both schemes; the `exact` path; idle connections kept 65 s (see Tests) |
| `agents/src/provider/main.ts` | offers `exact` when the facilitator answers; otherwise vouchers only |
| `agents/src/facilitator/main.ts` | the facilitator: `/supported`, `/verify`, `/settle`, `/health` |
| `agents/src/swarm/pricing.ts` | the re-pricing rule (pure) |
| `agents/src/swarm/reprice.ts` | writes ENS with the record key, then charges; logs on HCS |
| `agents/src/swarm/main.ts` | `exact`, the price from ENS at start, the repricer, the queue length |
| `agents/src/swarm/research.ts` | write-up capped at 384 tokens; the HCS sale line names an `exact` payment |
| `agents/src/buyer/client.ts` | follows a re-price through ENS, once |
| `agents/src/buyer/exact.ts` | an outside-style buyer: stock x402 client, checks ENS, pays, checks the receipt |
| `agents/src/ens/setRecord.ts` | sets a record-key record by hand (the public endpoint, a price) |
| `documents/x402-quickstart.md` | for other teams: find bob in ENS, pay with `exact`, check the receipt |
| `contract/Makefile` | `facilitator`, `facilitator-address`, `buy-exact`, `tunnel`, `set-endpoint`, `set-price`, `fund-bob-record` |
| `agents/package.json` | `@x402/core` and `@x402/hedera` 2.33.0, pinned |

## 4. Decisions

| Decision | Why |
|---|---|
| **Our own facilitator, not Blocky402** | No third party between a buyer and bob. Any Hedera facilitator would work: the provider just needs its URL. |
| **Facilitator on localhost only** | Only providers on this machine call it. It isn't a public service. |
| **Settle before the work** | The 120 s transaction window is shorter than a research answer can take. |
| **Member subnames: cut** | Names under `research.bob.queue.eth` need a third level in QueueRegistrar (a contract change, done together). And with one member (alice) there's nothing to alias yet. 14b is the money part, and it's the part that needs time to find buyers. |
| **Write-up cap 512 → 384 tokens** | See below. |

**The unused hold, explained.** A channel settles at its newest voucher, which is "spent + the last call's whole
hold". So the unused part of the **last** call's hold is paid when the channel closes. That's once per channel, not
per call: 2,774 units (0.0028 USDC) on channel 2. The write-up is the biggest hold, and a smaller cap shrinks it a
little. The real fix is in the escrow: let the payee close for **less** than the voucher (it would claim what its
receipts show). That's a contract change, so it's noted for checkpoint 17, when the escrow changes anyway.

**Known limits.**
- `REFUND OWED` is logged, not paid automatically.
- The Cloudflare quick tunnel gets a new URL each time it starts, so `make set-endpoint` follows every restart.
  The hosted app (checkpoint 18) ends that.
- Revenue from carol is still revenue from our own wallet. It proves the path; the bounty needs other teams.

## 5. Tests

`cd agents && npm test`: **71 pass** (17 new here; 14c added one).

- **`exact` (8, `provider/exact.test.ts`):** the 402 offers both schemes, with USDC by token id, bob's account id and
  the facilitator as fee payer. A valid transfer is settled before the model runs, and its receipt names that payment, for
  the price. The same question paid twice gets two receipts. A buyer can't change the amount, payee, asset or fee payer. A rejected or unsettled transfer runs
  nothing. After a re-price, old terms are refused. Work that fails after payment publishes nothing.
- **Re-pricing (8, `swarm/pricing.test.ts`):** each rule above, the 10-minute gap, the floor and the ceiling. ENS is
  written before the new price is charged, and a failed write changes nothing.
- **Buyer (1):** a re-price is followed only when ENS shows it; a name that changed more than its price is refused.
- An `exact` sale line still fits one HCS message.
- **Fixed on the way:** two tests failed on the last commit when the whole suite ran at once (ECONNRESET). Node closes
  idle connections after 5 s, and a buyer that pauses longer (signing, or a swarm working) reuses a socket that was
  just closed. The provider now keeps them 65 s. The live swarm could have hit this too.

I also checked offline (nothing sent) that the stock client signs the right transfer for our 402: −10,000 from the
buyer, +10,000 to `0.0.11741671`, with the facilitator as fee payer. It refuses anything over its default $1 cap.

## 6. Your steps

Run them from `contract/`. Paste me what each prints.

**a. Fund the facilitator** (it pays the fee for every `exact` payment, about $0.0001 each)

```bash
make facilitator-address                    # 0x231688012aCc43217C3506c437B9486167468F3a
make fund-wallet WALLET=0x231688012aCc43217C3506c437B9486167468F3a
```

**b. Fund bob's record key on Sepolia** (each re-price is one `setText`)

```bash
make fund-bob-record
```

**c. Run it locally.** Use four terminals, with `ollama serve` running.

```bash
make facilitator      # :4020. Prints its fee-payer account id
make provider         # alice. Restart it: it now offers exact too
make swarm            # bob. Should print "pays by: queue-voucher, exact (USDC to 0.0.11741671, …)"
make buy-exact        # carol pays one question with exact (~1 min)
make margin
```

**d. Make bob public.** Outside agents can't reach `localhost`.

```bash
brew install cloudflared
make tunnel                                               # prints https://<words>.trycloudflare.com
make set-endpoint URL=https://<words>.trycloudflare.com/x402
cd ../agents && node src/ens/checkResolve.ts research.bob.queue.eth && cd ../contract
make buy-exact                                            # now through ENS's new endpoint
```

**e. Post in the hackathon Discord** (you post). A draft:

> **Pay an AI agent per call with x402 on Hedera.** `research.bob.queue.eth` is a research swarm. It splits your
> question, buys the work from other agents, and answers with a quantum-safe signed receipt. 0.01 USDC a question,
> paid with the stock `@x402/hedera` `exact` client from your own testnet account. Everything you need (endpoint,
> price, payee) is in ENS. Quickstart: <link to documents/x402-quickstart.md>. **Free starter credits:** reply with
> your Hedera account (linked to USDC `0.0.429274`) and I'll send you 0.05 USDC.

For each team that asks, send credits (its account must be linked to USDC first):

```bash
make send-usdc TO=<their EVM address> AMOUNT=50000
```

Keep the tunnel, facilitator, alice's provider, bob's swarm and Ollama running while you want buyers.

## 7. Verified at the stop

- [x] `exact` pays bob, settles before the work, refuses changed terms, signs a receipt naming its payment (tests).
- [x] The stock client signs the right USDC transfer for bob's 402 (offline check).
- [x] The facilitator runs with its own funded account `0.0.11744388`, and the 402 names it as fee payer.
- [x] carol paid with `exact`: 10,000 USDC units, `0.0.11743453` → `0.0.11741671`, fee 0.025 HBAR paid by the
      facilitator (`0.0.11744388@1796469409.212056243`). bob's receipt checked; sale #4 on his topic with `paid.tx`,
      cost 1,970; `make margin`: 4 sales, 0.031860 USDC kept.
- [x] `research.bob.queue.eth`'s endpoint is `https://rated-beverly-cigarette-worked.trycloudflare.com/x402` in ENS
      (Sepolia `0x47200701…`), and `buy-exact` paid through it (`0.0.11744388@1796471020.129427482`).
- [x] The fix runs live: the same question paid twice gave two receipts, `0xc3920e82…` and `0x2673ae7d…` (sales #6, #7).
- [x] The rule held the price still: 7 sales, never 2 waiting, work at ~20% of the price. No `reprice` line yet.
- [ ] The Discord post is up. **Deferred:** you post it later, from `documents/discord-post.md`.

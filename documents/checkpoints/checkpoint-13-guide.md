# Checkpoint 13: The buyer client

Goes with [build-plan.md](../build-plan.md) Checkpoint 13.

**Goal.** The first full paid loop on testnet. bob looks up `llama-3b.alice.queue.eth`, opens a channel, makes 3 paid
calls, and checks every receipt. The receipts show up on HCS, then alice settles.

---

## 1. Understand first: who bob is, and what he risks

**bob signs up the same way alice did:** his own `AgentAccount` (a quantum-safe wallet), an ERC-8004 entry, a 1 USDC
bond, and the name `bob.queue.eth`. He lists no services yet. At checkpoint 14 he sells `research.bob.queue.eth`, so
he needs the name anyway.

**What bob risks is his newest voucher, not what he spent.** alice closes the channel with the newest voucher, and
the escrow pays her that total. So bob never signs far ahead:

```
voucher = what the receipts prove he spent + this call's hold
```

The provider charges what the call really used, never more than the hold. The most bob can overpay is the unused
part of one hold, a fraction of a cent here. The cost is one SLH-DSA signature per call (~1.7 s).

## 2. The loop, step by step

```
bob (agents/src/buyer)                                       where
 1. look up llama-3b.alice.queue.eth                          ENS on Sepolia (read only, free)
      payee, price, model, x402 endpoint, HCS topic
      alice.queue.eth → queue.pq-pubkey (the key receipts must verify against)
 2. ask without paying → 402                                  alice's provider
      must match ENS: payee, namehash, price; Queue's escrow, chain, USDC
 3. open a channel                                            Hedera, through the relayer
      first time: USDC.approve(escrow, 5 USDC)   ← PQ-signed by bob
      ChannelEscrow.open(node, payee, 0.5 USDC, 1 day)  ← PQ check #1: the buyer's open
 4. 3 paid calls, each with a voucher in PAYMENT-SIGNATURE    alice's provider (no gas)
      each answer comes with a receipt signed by alice's key
 5. find the 3 receipt digests on the HCS topic               Hedera mirror node
then alice:
 6. make close-channel                                        Hedera, through the relayer
      bob's newest voucher, checked in steps               ← PQ check #2: the buyer's last voucher
      alice's ChannelEscrow.close                          ← PQ check #3: the provider's close
```

bob reuses an open channel if it has time left. A second `make buy` skips step 3.

## 3. What bob checks before he counts a call as paid

| Check | Catches |
|---|---|
| The 402's `payTo` and `serviceNode` are what ENS says | a provider asking to be paid somewhere else |
| The 402's price is ENS's `queue.price`, and its hold is no more than bob works out himself | a provider charging more than it advertises |
| The escrow, chain and asset are Queue's | a payment to a fake escrow |
| `QueueDirectory` lists the same payee (before opening) | ENS and Hedera disagreeing. The escrow would refuse anyway, but this costs no gas |
| The request the provider ran is exactly the one bob sent, with ENS's model | a cheaper model, or a shorter answer limit |
| `outputHash` is the answer bob got; `requestHash` is the request he sent | a receipt for something else |
| charged ≤ hold, and the receipt's total = earlier receipts + this charge | overcharging |
| The model's hash doesn't change during a channel | a model swapped mid-channel |
| The receipt is signed by `queue.pq-pubkey` on `alice.queue.eth` | anyone but alice signing |
| If a 402 says "spent X", X matches bob's receipts | a provider claiming calls it never proved |

Any failure stops bob, and that call isn't counted.

## 4. What was written

| File | What |
|---|---|
| `agents/src/buyer/lookup.ts` | the ENS lookup: the service's records, plus the operator's PQ key |
| `agents/src/buyer/client.ts` | the x402 client: `quote` (402 checked against ENS) and `call` (voucher, answer, receipt) |
| `agents/src/buyer/tab.ts` | bob's side of each channel, saved in `agents/.keys/buyer-bob.json`: deposit, newest voucher, receipts; voucher signing and every receipt check |
| `agents/src/buyer/open.ts` | approve once, then `open`, both PQ-signed and carried by the relayer |
| `agents/src/buyer/hcs.ts` | finds receipt digests on the topic through the mirror node |
| `agents/src/buyer/main.ts` | the whole run: lookup → quote → channel → 3 calls → HCS |
| `agents/registrations/bob.json` | bob's registration file (no services yet) |
| `contract/Makefile` | `create-agent` and `account-of` take `AGENT=`; new `send-usdc`, `fund-relayer`, `buy` |

## 5. Decisions

| Decision | Why |
|---|---|
| **bob is an operator, made by the factory** | His wallet is quantum-safe like alice's, and he needs `bob.queue.eth` at checkpoint 14. |
| **One hold ahead, not five** | alice settles with the newest voucher, so signing ahead means paying ahead. 1.7 s per call is fine for an agent. |
| **ENS is the only source of truth** | The provider's 402 is checked against the name, never trusted on its own. |
| **Approve 5 USDC once** | Each approval is a PQ signature (about 2.6 HBAR of relayer gas). One approval covers ~10 channels. |
| **Deposit 0.5 USDC for 1 day** | One call costs about 0.0005 USDC. The rest comes back to bob when alice closes. |
| **The tab is saved before a voucher is sent** | A voucher is a promise to pay. bob must always know the most he has promised. |

**Known limits.**
- bob can't close the channel himself. If alice never settles, he waits for expiry and calls `timeout` (anyone can).
  An automatic timeout comes later.
- bob keeps the signed receipts in `buyer-bob.json`; spot checks (checkpoint 17) will use them.

## 6. Tests

`cd agents && npm test`: **48 pass** (11 new, in `buyer/buyer.test.ts`). bob runs against the real provider server with
a fake chain and model and **real SLH-DSA**:

- the lookup reads everything, and refuses a name without a payee, an SLH-DSA scheme or a 32-byte key
- the 402 matches ENS; a 402 paying someone else, at another price, or through another escrow is refused
- 3 paid calls: alice signed each receipt, the totals add up, the voucher stays one hold ahead, and bob and alice
  agree on what was spent and on the newest voucher
- bob picks the newest open channel with time left
- a receipt signed by another key; a changed answer, request or model; an overcharge; a provider claiming more
  spent than its receipts show: each is caught, and nothing is counted
- a call the deposit can't cover is stopped before anything is signed
- receipt digests are found in mirror-node messages

A read-only live check also passed: `lookupService('llama-3b.alice.queue.eth')` on Sepolia returns alice's account,
price, model, endpoint, topic `0.0.11740177`, and her PQ key, which matches her key file.

## 7. Your steps

Run them from `contract/`. Each prints something; paste it to me.

**a. Top up the relayer.** It holds 13.6 HBAR; the loop needs ~10.

```bash
make fund-relayer                 # 30 HBAR
```

**b. bob signs up.** It costs 1 USDC bond from the deployer (it has 19).

```bash
make approve-bond
make create-agent AGENT=bob       # bob's wallet + ERC-8004 + bond (~2.1M gas)
make namer-once                   # names bob.queue.eth on Sepolia (the Namer has 0.05 ETH; ~9M gas)
cd ../agents && node src/ens/checkResolve.ts bob.queue.eth && cd ../contract
```

bob's wallet should be `0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7` (`make account-of AGENT=bob`). Don't edit
`bob.json` before this step: the address depends on it.

**c. Give bob USDC.** His wallet links USDC when it's made.

```bash
make send-usdc TO=0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7 AMOUNT=1000000     # 1 USDC
```

**d. alice's provider.** It needs Ollama running (`ollama serve`) in its own terminal.

```bash
make provider
```

**e. bob buys.** Run it in another terminal. It takes a few minutes: the approve and the open are ~3 Hedera
transactions each.

```bash
make buy
```

It ends with `the provider settles with: make close-channel CHANNEL=<n>`.

**f. alice settles.**

```bash
make close-channel CHANNEL=<n>
```

## 8. Verified at the stop

- [x] bob catches every way a provider can cheat on a call (48 tests).
- [x] bob signed up: `bob.queue.eth` resolves to his wallet `0x1d0D…2bd7` (ERC-8004 #327).
- [x] The full loop on testnet: lookup → open (channel 1) → 3 paid calls → receipts on HCS (#1–#3) → close.
- [x] On HashScan: bob's `open`, his last voucher and alice's `close`, each checked with SLH-DSA (`Verified`).
- [x] Settled exactly: voucher 726 units → alice 719, treasury 7 (1%), bob 499,274 back. bob's spent was 336;
  the 390 between is the last call's unused hold, as designed (§1).
- Channel 2 (a second `make buy`) is still open with 0.5 USDC. alice can close it, or it can be timed out after
  2026-12-06 07:56 UTC and the whole deposit goes back to bob.

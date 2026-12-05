# Checkpoint 12 — The provider server

Goes with [build-plan.md](../build-plan.md) Checkpoint 12.

**Goal.** alice's service answers paid requests: it checks bob's voucher without gas, runs the model, and hands back
the answer with a receipt she signed. Every receipt is also logged on HCS.

---

## 1. Understand first: hold, then charge

The price is per token (`0.002 USDC / 1k tokens`, so 2 USDC units a token), but nobody knows how many tokens an
answer will use until it's written. So each call works in two steps:

```
hold    = the most this call can cost  = (prompt bytes + 64 template tokens + max_tokens) × price
charge  = what it really cost           = (prompt tokens + output tokens) × price, never more than the hold
```

Every token is at least one byte, so the prompt's byte length is a safe upper bound on its tokens.

The **credit** is what bob's newest voucher still allows:

```
credit = min(newest voucher, deposit) − spent so far
```

alice serves a call only if `credit ≥ hold`. Signing a voucher takes bob ~1.7 s, so he signs **ahead**: one voucher
for, say, 5 calls' worth, and he reuses it until it runs out. When it runs out, the 402 says how much has been spent,
and he signs a bigger one.

## 2. One call, step by step

```
bob                                   alice's provider
 │ POST /x402 {messages}                    │
 │ ───────────────────────────────────────▶ │  no payment
 │ ◀─────────────────────────────────────── │  402: hold, escrow, serviceNode, payTo
 │ POST + PAYMENT-SIGNATURE (voucher)       │
 │ ───────────────────────────────────────▶ │  1. channel is for this service, paid to alice, open, not about to expire
 │                                          │  2. bob's SLH-DSA signature on the voucher (~2 ms, no gas)
 │                                          │  3. keep it if it's the newest (saved to disk)
 │                                          │  4. credit ≥ hold?  else 402 insufficient_credit
 │                                          │  5. Ollama, temperature 0, seed 42
 │                                          │  6. charge, save; sign the receipt (alice's SLH-DSA key)
 │ ◀─────────────────────────────────────── │  200: answer + receipt + PAYMENT-RESPONSE
 │                                          │  7. receipt → HCS topic (in the background)
```

Calls on one channel run **one at a time**, so the same credit is never spent twice.

## 3. The receipt

An EIP-712 message, `Receipt(channelId, serviceNode, requestHash, outputHash, modelHash, cumulativeAmount)`, domain
`Queue Receipt` v1, chain 296, the escrow. EIP-712 means a contract can rebuild it later, when spot checks need it
(checkpoint 17). It is signed under its own context, `queue/receipt/v1`, so a receipt can never pass as a voucher or a
call.

| Field | What it is |
|---|---|
| `requestHash` | keccak of the exact JSON sent to Ollama. That JSON comes back with the answer, so anyone can re-run it. |
| `outputHash` | keccak of the answer |
| `modelHash` | the model's digest in Ollama (which exact weights) |
| `cumulativeAmount` | everything the channel has spent so far, this call included |

bob checks it against `queue.pq-pubkey` on `alice.queue.eth` (checkpoint 13).

**On HCS** goes one line of JSON per call, without the 7,856-byte signature: one HCS message holds at most 1,024
bytes. The digest in it matches the signed copy bob keeps.

## 4. What was written

| File | What |
|---|---|
| `agents/src/provider/server.ts` | the HTTP server: 402, voucher check, model, charge, receipt |
| `agents/src/provider/channels.ts` | each channel's newest voucher and spending, saved in `agents/.keys/provider-<service>.json` |
| `agents/src/provider/price.ts` | price text → units; hold and charge |
| `agents/src/provider/receipt.ts` | the receipt: digest, sign, verify |
| `agents/src/provider/x402.ts` | the x402 v2 messages for `queue-voucher` |
| `agents/src/provider/ollama.ts` | the fixed-shape Ollama request; the model's hash |
| `agents/src/provider/hcs.ts`, `createTopic.ts` | the receipt topic (Hedera SDK `@hiero-ledger/sdk` 2.91.0) |
| `agents/src/provider/chain.ts`, `main.ts` | reads the escrow and the directory; starts the server |
| `agents/src/provider/close.ts` | settles a channel: the buyer's voucher checked in steps, then alice's PQ-signed `close` |
| `agents/src/operator/publish.ts` | alice republishes her registration file to ERC-8004, signed by her PQ key |
| `agents/src/relayer/relay.ts` | the step-by-step signature check moved into `proveInSteps`, so `close.ts` can use it too |
| `agents/src/namer/namer.ts` | also follows ERC-8004 `URIUpdated` (new services), and a fix below |

## 5. Decisions

| Decision | Why |
|---|---|
| **`llama3.2:3b` as `llama-3b.alice.queue.eth`** | 70B needs ~43 GB; this Mac has 16 GB. The name says what runs. `llama-70b` stays until pruning (checkpoint 17). |
| **Only `queue-voucher` in the 402 for now** | Hedera `exact` needs its own facilitator and key; it comes with outside agents at checkpoint 14. |
| **Hold first, charge what was used** | The price is per token. The buyer never pays more than the hold, and alice never serves without credit. |
| **Save before answering** | The newest voucher *is* alice's money. A crash after answering must not lose it. |
| **Refuse channels within 15 minutes of expiry** | Closing takes ~5 Hedera transactions. After expiry only bob's `timeout` works. |
| **Older vouchers are still accepted** | A buyer may resend one; credit always comes from the newest, which is never replaced by a smaller one. |
| **Publishing goes through ERC-8004** | alice's account owns her entry, so only her PQ key can change her services. The Namer acts only for accounts holding a bond (made by the factory). |
| **Relayer pays HCS and holds the submit key** | It already has HBAR and a Hedera account. Only Queue's runtime can post to the topic. |

**A fix in the Namer.** Before, if someone signed up asking for a name already taken (say `alice`), the Namer refused
to rename but still listed *their* services under `alice.queue.eth`, paid to *their* account. Now it first checks that
the existing name pays the same account, and skips everything otherwise.

**Known limits.**
- Signing each receipt adds ~1.7 s to every answer.
- Over plain HTTP, someone watching the traffic could resend bob's voucher header and use up the rest of its credit
  (never more than he signed). Hosted endpoints must use HTTPS (checkpoint 20).
- Closing is a command for now. Closing on its own when a channel is idle, nearly full or near expiry comes later.

## 6. Tests

`cd agents && npm test`: **37 pass** (21 new).

| Suite | Proves |
|---|---|
| `provider.test.ts` (9) | price parsing; costs round up; the hold; credit; the receipt digest is EIP-712 worked out by hand; only alice's key verifies a receipt, and only that receipt; the HCS line fits in 1,024 bytes; bad payment headers and bad request bodies are refused; the ledger survives a restart |
| `server.test.ts` (11) | the whole server, with a fake chain and model and **real SLH-DSA**: the 402 says what and where to pay; a PQ voucher pays and alice's receipt verifies; one voucher keeps paying until used up; three calls at once are charged three times, in order; a charge never exceeds its hold; running out gives a 402 with what was spent, and a bigger voucher fixes it; an older voucher never replaces the newest; a raised amount or the wrong signer is refused; a plain wallet pays with ECDSA; wrong service, wrong payee, closed, unknown or expiring channels are refused |
| `namer.test.ts` (+1) | `queue.hcs-topic` is written; a bad topic id is refused |

## 7. Your steps

Each step prints something; paste it to me.

**a. Ollama and the model** (~2 GB; you have ~12 GB free)

```bash
brew install ollama
ollama serve                      # leave it running in its own terminal
ollama pull llama3.2:3b
```

Check that it gives the same answer twice (this is what spot checks depend on):

```bash
for i in 1 2; do curl -s localhost:11434/api/chat -d '{"model":"llama3.2:3b","stream":false,"messages":[{"role":"user","content":"Name three rivers."}],"options":{"temperature":0,"seed":42,"num_ctx":4096,"num_predict":64}}' | shasum; done
```

The two lines should match.

**b. The receipt topic** (the relayer pays about a cent)

```bash
cd contract
make create-topic
```

Paste me the topic id. I'll put it in `alice.json` as llama-3b's `hcsTopic`.

**c. Publish, then name** (the relayer pays ~3 HBAR: 2 signature steps + `execute`)

```bash
make publish-agent
make namer-once
cd ../agents && node src/ens/checkResolve.ts llama-3b.alice.queue.eth
```

**d. Start the provider and ask without paying**

```bash
cd contract && make provider
# in another terminal:
curl -i -X POST localhost:4021/x402 -H 'content-type: application/json' -d '{"messages":[{"role":"user","content":"Say hi"}]}'
```

It should answer `402 Payment Required`, with `payTo` = alice's account and `serviceNode` = llama-3b's namehash.
A paid call on testnet needs bob's channel: that's checkpoint 13.

## 8. Verified at the stop

- [x] A voucher pays, a receipt comes back signed by alice, spending adds up, and every way to cheat is refused
  (37 tests).
- [x] Ollama gives the same answer every time: 3 runs of the same request, identical text (29 + 20 tokens). Model
  `llama3.2:3b`, digest `a80c4f17…5b8b72`, on the M4's GPU (Metal).
- [x] The receipt topic exists on HashScan: [`0.0.11740177`](https://hashscan.io/testnet/topic/0.0.11740177).
- [x] alice published `llama-3b` herself (ERC-8004 #285, PQ-signed); the Namer listed it in `QueueDirectory` as token #2
  and named it on Sepolia. `llama-3b.alice.queue.eth` resolves to alice's account with its price, model, x402
  endpoint and HCS topic.
- [x] The live provider answers 402 with the right payee and service: `payTo` alice's account, `serviceNode`
  `0xffc1bd44…43eb` (llama-3b), hold 660 units for "Say hi" with 256 tokens max. Ollama was not called.

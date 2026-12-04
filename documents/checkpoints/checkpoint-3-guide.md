# Checkpoint 3 — The JavaScript signer matches the contract

Goes with [build-plan.md](../build-plan.md) Checkpoint 3. Written by Claude, at your request.

**Goal.** Our agents can make quantum-safe signatures in JavaScript that the Hedera contract accepts, and they know how
to split each on-chain check into steps that fit Hedera's SHA-256 cap.

---

## 1. Why this needed checking

A standard like FIPS 205 says what to compute, but two libraries can still lay out the bytes differently: the order
of the key halves, how the context is framed, which bits pick a tree. The only proof that our JS signer and the
Solidity verifier agree is to sign in one and verify in the other, in **both** directions.

## 2. What was built (`agents/`, a new Node/TypeScript package)

| File | What it does |
|---|---|
| `src/pq/slhDsa.ts` | `keygen`, `sign`, `verify` over `@noble/post-quantum` 0.7.1. Signing is **hedged** (fresh randomness every time) unless a test asks for deterministic signing. |
| `src/pq/stepPlan.ts` | `measureWork` re-runs the contract's verification in JS, line by line from the Yul, and counts SHA-256 blocks for the message hash + FORS and for each of the 7 layers. `planSteps` packs layers into steps of at most **3,000 blocks** (75% of Hedera's ~4,000 cap) and cuts the signature into the `start` and `resume` pieces. It refuses an invalid signature, so we never pay to send one. |
| `src/pq/stepPlan.test.ts` | 5 tests (below). |
| `src/pq/writeFixtures.ts` | Writes 3 noble signatures and their plans to `contract/test/fixtures/noble-slhdsa.json`. Seeded, so running it again gives the same file. |
| `src/pq/bench.ts` | Times keygen, sign, verify and plan. Counts 2-step vs 3-step checks. |

Plus `contract/test/integration/SlhDsaStepVerifierNobleTest.t.sol` (moved at checkpoint 7), the Foundry side of the check, and
`fs_permissions` in `foundry.toml` so tests can read `test/fixtures`.

Commands, from `agents/`: `npm test`, `npm run typecheck`, `npm run fixtures`, `npm run bench`.

## 3. Results

**Rust → JS:** noble accepts all 4 signatures made by Quantum Smart Wallet's Rust signer.

**JS → Solidity:** the 3 noble signatures (a text message, a 32-byte hash like the wallet will sign, an empty
message) pass the original one-transaction verifier **and** `SlhDsaStepVerifier`, using the split the JS planner
chose (4 + 3 layers each).

**The JS work count is exact:** for test vector 0 it gives 4,116 blocks in total, and 1,870 + 2,246 for a 3 + 4
split, the same numbers as the Foundry trace. So when the planner says a step is under the cap, it is.

**Timing** (Apple M4, Node 24, 40 signatures):

| | Time |
|---|---|
| keygen | 231 ms |
| **sign** | **~1.7 s** median (1.6–3.2 s) |
| verify | 2 ms |
| plan | 4 ms |

All 40 checks fit in **2 steps**. The heaviest step was 2,948 blocks; the heaviest whole check was 4,716.

## 4. What the 1.7 s means for vouchers (checkpoints 12–13)

Checking is instant (2 ms), so the provider can check every voucher. Signing is slow, so the buyer **can't sign one
voucher per call** without adding 1.7 s to every call. Instead:

- The buyer signs ahead, in the background. Each voucher's running total covers the next few calls, not just this one.
- The provider serves calls as long as the latest voucher covers them, so this is a small credit.
- The credit limit bounds what the provider can lose if a buyer stops paying.

If 1.7 s turns out too slow in practice, the fallback is the Rust signer compiled to WASM (`rslh`).

## 5. Check

```bash
cd agents && npm test && npm run typecheck
cd ../contract && forge test
```

## 6. Verified at the stop

- [x] `npm test`: 5 / 5. `npm run typecheck`: clean.
- [x] `forge test`: 31 / 31, including the 2 noble fixture tests.
- [x] Signer chosen: `@noble/post-quantum` 0.7.1.
- [x] Signing time recorded (~1.7 s); its effect on voucher design written down (§4).
- [x] ARCHITECTURE §6.5, §7.4 and §12 updated.

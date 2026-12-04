# Checkpoint 2 — Quantum-safe signature check on Hedera

Goes with [build-plan.md](../build-plan.md) Checkpoint 2.

**Goal.** Prove that Hedera can check a quantum-safe signature in a real transaction, and learn what it costs, before
we build the wallet on top of it.

**Go/no-go.** If this fails, we change the wallet design before writing anything else.

---

## 1. What SLH-DSA is, in plain words

A normal Ethereum signature (ECDSA) is safe because one math problem is hard. A large enough quantum computer could
solve that problem, and then anyone could sign as you.

**SLH-DSA** is a signature built only from **hash functions** (here SHA-256). Quantum computers are not known to break
hashes, so the signature stays safe. NIST made it a standard in 2024 (FIPS 205). We use the variant
**SLH-DSA-SHA2-128s**:

| | ECDSA | SLH-DSA-SHA2-128s |
|---|---|---|
| Public key | 64 bytes | **32 bytes** |
| Signature | 65 bytes | **7,856 bytes** |
| On-chain check | ~3,000 gas (a built-in shortcut) | **~1M gas** (thousands of SHA-256 hashes in Solidity) |

That table is the whole design problem of Queue. A signature is about 120 times bigger and costs about 300 times more
gas. That is why Queue checks it on-chain only when a payment channel **opens** and **closes**, and never on each call.

## 2. Why the signature size is a problem on Hedera

A normal Hedera transaction can be at most **6 KB**. Our signature alone is 7.9 KB.

Hedera fixed this with **jumbo transactions (HIP-1086)**. A contract call sent as an Ethereum transaction (through the
JSON-RPC relay, which is what Foundry uses) can carry up to about **128 KB** of input. Docs:
`docs.hedera.com/native/smart-contracts/ethereum-transaction#handling-large-calldata-payloads`.

Two things we don't know yet, and this checkpoint answers both:

1. Does the relay accept our ~8.5 KB call in practice?
2. What does a check really cost on Hedera? Every byte of input costs gas too: 16 gas per non-zero byte, so about
   125,000 gas for the signature alone, before any hashing.

## 3. What we reuse

`SlhDsaSha2_128s.sol` from **Quantum Smart Wallet** (MIT, by Andrey Sobol, commit `868d1d1`). It is the only part of
that project we take: their wallet runs on a test network with a new kind of transaction that Hedera doesn't have.

- `contract/src/crypto/SlhDsaSha2_128s.sol`: the verifier. **Copied unchanged**, with a source note added at the top.
  `SlhDsaSha2_128s` is a library; `SlhDsaVerifier` is a small contract that wraps it so it can be deployed.
- `contract/test/crypto/` (moved to `test/unit/crypto/` and `test/utils/Vectors.sol` at checkpoint 7): their 11 tests and 4 test signatures (`Vectors.sol`), with only the import path changed.

The verifier hashes through the **SHA-256 precompile** at address `0x02`. A precompile is a function built into the
chain itself, not a contract. We already checked that Hedera has this one. It also uses `MCOPY`, an instruction added
in the Cancun upgrade, which matches our `evm_version`.

**Already checked (Claude, 2026-12-04):**

- `forge test`: **11 / 11 pass.** That covers valid signatures, a wrong message, key or context, wrong lengths, and
  single flipped bits.
- Local gas for one check: **~1,016,000** when the signature arrives as transaction input (measured through the
  probe). The verifier's own test showed 1,566,780, but that test first copies the signature in memory and packs it
  again for the call, which a real transaction never does. So the ~1.1M in our notes holds. Hedera's number is the
  one that counts.
- Compiled size: **1,910 bytes**, far under the 24 KB limit.

## 4. The probe: `SlhDsaProbe.sol` (written by Claude in your Herit style, at your request)

A **probe** is a tiny contract whose only job is to test something. Ours sends a signature to the verifier **inside a
real transaction** and records the answer.

Why not just ask the verifier with `cast call`? `cast call` is a read: nothing gets sent to the network, it costs
nothing, and it leaves no trace. It shows that the math works on Hedera's EVM. It does **not** show that a real 8.5 KB
transaction gets through, or what it costs. The probe shows both, and the result stays on HashScan as proof.

File: `contract/src/probe/SlhDsaProbe.sol`

What it needs:

- A constructor that takes the deployed `SlhDsaVerifier` and keeps it in an `immutable`.
- An event `Checked(bool ok, uint256 gasUsed)`.
- A function `check(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)` that:
  1. reads `gasleft()` before the call,
  2. asks the verifier,
  3. emits `Checked` with the answer and the gas the check used,
  4. returns the answer.

Hints:

- Use `calldata` for the four `bytes` inputs, not `memory`. Copying 7.9 KB into memory costs gas for nothing.
- Import with `import {SlhDsaVerifier} from "src/crypto/SlhDsaSha2_128s.sol";`, and name the immutable `I_VERIFIER`, as in Herit.
- NatSpec: one short line per item.
- About 20 lines in all. Ask me if you get stuck.

Test: `contract/test/probe/SlhDsaProbe.t.sol`, 5 tests, all passing:

- the verifier is stored, and a zero address is refused
- a valid vector → returns `true`, and the `Checked` event says `true` with a gas number
- one flipped byte in the signature → returns `false`, and the event says `false`
- the right signature on the wrong message → `false`

`forge lint` warns about three things inside the copied verifier (`encodePacked`, a `uint8` cast, a `revert` in a
loop). All three are safe: the context is checked to be at most 255 bytes before the cast, and the packing follows
FIPS 205 exactly. We leave the copied file unchanged on purpose.

## 5. Before the deploy: a Hedera testnet account (you)

Use a **new** keystore for Hedera. Don't reuse `sepolia-acc`, which owns `queue.eth`.

```bash
cast wallet new                                    # copy the private key it prints
cast wallet import queue-hedera --interactive      # paste it, set a password
cast wallet address --account queue-hedera         # your EVM address
```

Then fund it. Go to `portal.hedera.com/faucet`, paste that address, and click **RECEIVE 100 TESTNET HBAR**. This
creates your Hedera account. It starts as a "hollow" account (it has an ID but no key on file yet). Your first
transaction signed with this key completes it, so that part happens by itself when you deploy.

Check that the HBAR arrived:

```bash
cast balance $(cast wallet address --account queue-hedera) --rpc-url https://testnet.hashio.io/api --ether
```

## 6. The deploy and the check (Claude writes the scripts, you run them)

Claude adds:

- `script/DeploySlhDsa.s.sol`: deploys `SlhDsaVerifier`, then `SlhDsaProbe` pointing at it.
- `script/CheckSlhDsa.s.sol`: sends one real `check` transaction using test vector 0, and one with a flipped byte.

You run them with `--account queue-hedera` on `hedera_testnet`.

## 7. Check

```bash
cd contract
forge build
forge test
```

## 8. Verified at the stop

- [x] `forge test` passes: 16 / 16, including the probe tests.
- [x] Deployed on Hedera testnet; addresses are in `documents/deployments.md`.
- [x] A valid signature ends `Verified` on Hedera (in two transactions, see §11).
- [x] A signature with a flipped byte ends `Rejected`.
- [x] The real gas numbers are in ARCHITECTURE §12.
- [x] **Go/no-go recorded:** no-go as one transaction, **go** as steps (checkpoint 2b).

---

## 9. Finding: Hedera limits SHA-256 work per transaction (2026-12-04)

**What happened.** The deploy worked: `SlhDsaVerifier` `0x851138e2d612EDc700978e352DcAf7375f8de3fa`, `SlhDsaProbe`
`0x3b4D32f9AF2712531F3C642E1bB8307B223f553F`. The first real `check` failed with `INSUFFICIENT_GAS`
(tx `0x3aa229a4…0433b6`, gas limit 1,610,979, charged 1,166,320 gas = 2.03 HBAR). The "true / false" lines Foundry
printed came from its local practice run, not from Hedera.

**It isn't gas.** Even a free simulated call with 15M gas fails the same way. We measured with throwaway contracts
whose constructor loops a piece of work. Hedera estimates the cost without deploying anything:

| Test | Result on Hedera testnet |
|---|---|
| 20,000 loops of plain `keccak256` math (12.8M gas) | works |
| `MCOPY` in a loop | works, normal price |
| SHA-256 precompile, 64-byte input | **1,999 calls work, 2,000 fail** (~713k gas) |
| SHA-256 precompile, 646-byte input | **~369 calls work** |
| SHA-256 precompile, empty input | 2,092+ calls work |

So Hedera caps the **total SHA-256 work** in one transaction at about **4,000 SHA-256 blocks** (a block is 64 bytes
of input). It counts work, not gas. This matches HIP-1249, where Hedera meters "operations" from timing benchmarks,
precompiles included. It surfaces as `INSUFFICIENT_GAS`, and the docs give no number for it.

**One SLH-DSA check needs 2,025 SHA-256 calls, which is 4,116 blocks.** That is about 3% over the cap. Input sizes:
1,784 × 102 B, 231 × 118 B, 7 × 646 B, 2 × 68 B, 1 × 310 B.

**Go/no-go: no-go as one transaction.** The design has to change. See the options in the chat on 2026-12-04.

## 10. The fix: checkpoint 2b, a check in steps (chosen 2026-12-04)

`contract/src/crypto/SlhDsaStepVerifier.sol` replaces the probe.

```
start(pk, message, ctx, head, layers)   head = R + FORS + the first `layers` layers
   → hashes the message, runs FORS and those layers, saves {digest, node, nextLayer}
resume(jobId, pk, chunk, layers)        chunk = the next `layers` layers
   → continues from the saved node
the step that reaches layer 7           → node == PK.root ? Verified : Rejected
isVerified(pk, ctx, message)            → what the wallet will ask at checkpoint 5
```

**Why splitting is safe.** Each step only continues a calculation the contract did itself, from the saved node. To
end with `Verified` using a fake piece, you'd have to make the remaining layers hash to the key's root. That means
forging SLH-DSA. Jobs are keyed by `(sender, pk, digest)`, so nobody can push or spoil another sender's job.

**Work per layer is not fixed.** It depends on the message's digits, from ~535 to ~1,080 blocks per layer, plus ~371
for FORS. So the split is chosen off-chain by the signer (checkpoint 3). For test vector 0, 3 + 4 layers gives
**1,870 + 2,246 blocks**, both about half the cap.

**Tests (18).** One-, two- and three-step splits; FORS-only first step; all 4 vectors against the original verifier;
flipped bytes in FORS and in the last layer; wrong message; a fuzz test that flips random bytes and must agree with
the original verifier; and the job rules (stranger, wrong key, finished job, too many layers, zero layers, bad
lengths, short key, long context).

**Lint notes kept on purpose:** "event after an external call" (the only calls go to the SHA-256 precompile, which
can't call back) and "revert in a loop" (it only fires if SHA-256 itself fails).

**Run on Hedera.** Each command needs your keystore password.

```bash
cd contract
forge script script/DeploySlhDsa.s.sol --rpc-url hedera_testnet --account queue-hedera \
  --sender 0x23Ea13c1262122c787387f147093Fd05Dc20d4C6 --with-gas-price 1830gwei \
  --gas-estimate-multiplier 200 --broadcast --slow

VERIFIER=0x... forge script script/CheckSlhDsa.s.sol --rpc-url hedera_testnet --account queue-hedera \
  --sender 0x23Ea13c1262122c787387f147093Fd05Dc20d4C6 --with-gas-price 1830gwei \
  --gas-estimate-multiplier 200 --broadcast --slow

# then the same with a tampered signature, which must end Rejected:
TAMPER=true VERIFIER=0x... forge script script/CheckSlhDsa.s.sol ...same flags...
```

`--gas-estimate-multiplier 200` gives each transaction twice the gas Foundry estimates on your machine, because Hedera
adds more for large inputs. Unused gas is refunded, but the wallet must hold the full amount before sending.

## 11. Result on Hedera testnet (2026-12-04): go

| What | Tx | Gas used | Events |
|---|---|---|---|
| Deploy `SlhDsaStepVerifier` → `0xE61137F388DB84725338cD4376849893C1868cfE` (`0.0.11729964`) | `0xbb82671e…d5ca25` | 1,004,718 | |
| Valid signature, step 1 (`start`, FORS + 3 layers) | `0x5fc60222…b0d9d3` | 671,604 | `Stepped` |
| Valid signature, step 2 (`resume`, 4 layers) | `0x16fc4d08…f992a0` | 631,541 | **`Verified`** |
| Tampered signature, step 1 | `0x2541481d…fde6a2` | 671,604 | `Stepped` |
| Tampered signature, step 2 | `0xbd14c9cc…6fa7c` | 609,352 | **`Rejected`** |

- `isVerified(pk, ctx, "hello from rslh")` on the live contract returns `true`, and `false` for any other message.
- **Cost of one full check: ~1.30M gas, about 2.3 HBAR** at the 1,740 gwei Hedera actually charged.
- On Hedera the steps use less gas than the local estimate, so `--gas-estimate-multiplier 200` is more than enough. It
  only means the wallet must hold more HBAR up front.

# Checkpoint 5 — `AgentAccount` part 1

Goes with [build-plan.md](../build-plan.md) Checkpoint 5.

**Goal.** A wallet on Hedera that only moves money when its owner's **quantum-safe key** has signed the exact action.
No ordinary (ECDSA) key can move its funds. This is the heart of Queue: every agent's money sits in one of these.

**What part 1 covers:** the key, the nonce, `execute`, `isValidSignature`, receiving HBAR, and linking USDC.
**Later parts:** registering itself in ERC-8004 (checkpoint 7), spending policy and pending actions (15), passkey
approve and freeze (16).

Read §2 and §3 before writing anything. Two ideas there decide the whole contract.

---

## 1. The picture

```
 agent's server (off-chain)                    Hedera
 ─────────────────────────                     ──────
 1. build the action: "send 5 USDC to bob"
 2. message = hash(chain, wallet, nonce, action)
 3. sign message with the SLH-DSA secret key
 4. plan the steps (agents/src/pq/stepPlan.ts)
                          relayer ──────────►  SlhDsaStepVerifier.start(...)   step 1
                          relayer ──────────►  SlhDsaStepVerifier.resume(...)  step 2 → Verified
                          relayer ──────────►  AgentAccount.execute(target, value, data, nonce)
                                                  ├─ rebuild message from these inputs
                                                  ├─ verifier.isVerified(pk, ctx, message)?  must be yes
                                                  ├─ nonce = nonce + 1
                                                  └─ target.call{value}(data)   ← the money moves
```

The **relayer** is any account with HBAR that sends the transactions and pays the gas. It uses an ordinary key, so a
quantum computer could steal *its* key. That doesn't matter: the relayer can only carry actions the quantum-safe key
already signed. A bad relayer can delay or drop an action. It can never invent one.

## 2. Idea 1: the wallet doesn't check the signature itself

In checkpoint 2 we learned that a full SLH-DSA check doesn't fit in one Hedera transaction. So the check happens
**before** `execute`, in 2–3 steps on `SlhDsaStepVerifier`, and ends with "this key signed this message" recorded
on-chain. `execute` only asks one cheap question:

```solidity
I_VERIFIER.isVerified(pk, CTX_EXECUTE, abi.encodePacked(message))
```

and `execute` **rebuilds `message` itself** from its own inputs. It never takes the message from the caller. That
matters: if the caller could hand in any already-verified message, they could pair it with a different action.

## 3. Idea 2: the message must pin down everything

The message is a hash of every input that changes what happens:

```solidity
bytes32 message = keccak256(abi.encode(block.chainid, address(this), nonce, target, value, keccak256(data)));
```

| Part | Stops this attack |
|---|---|
| `block.chainid` | replaying a Hedera testnet signature on mainnet (or any other chain) |
| `address(this)` | replaying alice's signature on bob's wallet, if they ever shared a key |
| `nonce` | replaying the same action twice ("send 5 USDC" signed once, sent ten times) |
| `target`, `value`, `keccak256(data)` | changing the action: a different recipient, amount or call |

`abi.encode`, never `abi.encodePacked`, so two different input sets can never give the same bytes.

**The nonce** is a counter. `execute` only accepts `nonce == s_nonce`, then adds 1 **before** making the call. So:

- each signed action works once,
- actions run in order,
- and if the call tries to call back into the wallet (re-entrancy), the nonce has already moved on.

## 4. Two contexts, one key

SLH-DSA signs a message together with a **context** string (up to 255 bytes). Two contexts keep two kinds of
signatures apart, even with the same key:

```solidity
bytes internal constant CTX_EXECUTE = "queue/agent-account/execute/v1";
bytes internal constant CTX_ERC1271 = "queue/agent-account/erc1271/v1";
```

`execute` only accepts messages verified under `CTX_EXECUTE`. `isValidSignature` only accepts `CTX_ERC1271`. So a
signed consent for an ENS record can never be replayed as a payment, or the other way round.

## 5. `isValidSignature` (ERC-1271)

ERC-1271 is how a contract wallet says "yes, I signed this hash". ENSIP-28 (checkpoint 10) uses it to prove the
`AgentAccount` agreed to be listed under `alice.queue.eth`:

```solidity
function isValidSignature(bytes32 hash, bytes calldata) external view returns (bytes4)
```

- returns `0x1626ba7e` (the "yes" value) if `isVerified(pk, CTX_ERC1271, abi.encodePacked(hash))`,
- otherwise returns `0xffffffff`.

The `bytes` signature argument is ignored on purpose: the real 7.9 KB signature was already checked in steps. ENSIP-28
still requires a non-empty value in the record. The Namer will store a short marker such as `0x01`.

## 6. Money on Hedera: two things that differ from Ethereum

**HBAR has 8 decimals inside the EVM.** One HBAR is `100_000_000` **tinybars**. In a transaction you send weibars
(18 decimals), but by the time the contract runs, `msg.value` and `address(this).balance` are in tinybars. So
`execute(bob, 1e8, "", n)` sends **1 HBAR**, not 0.0000000001.

**A Hedera account must "associate" a token before it can hold it.** USDC on Hedera testnet is an HTS token
(`0.0.429274`, EVM address `0x0000000000000000000000000000000000068cda`). The wallet links itself in its constructor
through the Hedera Token Service precompile at `0x167`:

```solidity
(bool ok, bytes memory result) = address(0x167).call(
    abi.encodeWithSignature("associateToken(address,address)", address(this), usdc)
);
// ok must be true and abi.decode(result, (int64)) must be 22 (SUCCESS)
```

Foundry's local chain has no `0x167`, so the tests put a small mock there with `vm.etch`. Passing `address(0)` for
USDC skips the association, which keeps most tests simple.

## 7. What you write: `contract/src/AgentAccount.sol`

Herit style: banners, `@author Kelechi Kizito Ugwu`, `I_UPPER` immutables, `s_` storage, `AgentAccount__Name`
errors, short NatSpec.

**State**

| Name | Kind | What |
|---|---|---|
| `I_VERIFIER` | `SlhDsaStepVerifier` immutable | the step verifier from checkpoint 2b |
| `I_PK_SEED`, `I_PK_ROOT` | `bytes16` immutables | the 32-byte public key in two halves (an `immutable` can't be `bytes`) |
| `s_nonce` | `uint256` | next nonce to accept |

**Constructor** `(SlhDsaStepVerifier verifier, bytes memory pk, address usdc)`: zero-address check on the verifier,
`pk.length == 32`, split the key, associate `usdc` unless it's `address(0)`.

**Functions**

| Function | Does |
|---|---|
| `execute(address target, uint256 value, bytes calldata data, uint256 nonce) returns (bytes memory)` | nonce must equal `s_nonce`; rebuild the message; must be verified under `CTX_EXECUTE`; `s_nonce++`; call; if the call fails, revert with its error; emit `Executed` |
| `isValidSignature(bytes32 hash, bytes calldata) view returns (bytes4)` | §5 |
| `messageOf(uint256 nonce, address target, uint256 value, bytes calldata data) view returns (bytes32)` | the message for these inputs; the agent's server calls it to know what to sign |
| `publicKey() view returns (bytes memory)` | `abi.encodePacked(I_PK_SEED, I_PK_ROOT)` |
| `getNonce() view returns (uint256)` | `s_nonce` |
| `receive() external payable` | accept HBAR |

**Errors:** `AgentAccount__ZeroAddress`, `AgentAccount__BadKeyLength`, `AgentAccount__AssociateFailed(int64 code)`,
`AgentAccount__WrongNonce(uint256 expected, uint256 given)`, `AgentAccount__NotSigned(bytes32 message)`,
`AgentAccount__CallFailed(bytes reason)`.

**Events:** `Executed(uint256 indexed nonce, address indexed target, uint256 value, bytes data)`.

**Hints**

- Order inside `execute`: check nonce → rebuild message → check verified → `s_nonce++` → call → emit. Checks,
  then effects, then the outside call.
- `execute` is open to anyone. Whoever sends it, it can only run what the key signed.
- `bytes.concat(I_PK_SEED, I_PK_ROOT)` gives the key back as `bytes` for `isVerified`.
- Keep the contexts as `bytes` constants so they pass straight into `isVerified`.

## 8. Tests: `contract/test/unit/AgentAccountTest.t.sol` (written together)

**Unit tests use a mock verifier** (`test/utils/MockStepVerifier.sol`, Claude writes it): the test marks a message as
verified, so each test stays fast and checks one rule.

| Test | Proves |
|---|---|
| `testExecutesASignedCall` | a verified message runs: HBAR or a call reaches the target, nonce goes to 1, `Executed` emitted |
| `testUnsignedCallReverts` | no verification → `AgentAccount__NotSigned` |
| `testWrongNonceReverts` | nonce 5 when 0 is expected → `AgentAccount__WrongNonce` |
| `testSignedCallRunsOnlyOnce` | the same inputs again → the nonce moved on, so it reverts |
| `testChangedValueIsNotSigned` | signed "send 1 HBAR", sent "send 2 HBAR" → reverts |
| `testChangedTargetIsNotSigned` | same, different recipient |
| `testChangedDataIsNotSigned` | same, different call data |
| `testOtherChainIsNotSigned` | `vm.chainId(295)` changes the message → reverts |
| `testExecuteContextIsNotA1271Signature` | verified under `CTX_EXECUTE` → `isValidSignature` says no |
| `test1271SaysYesWhenVerified` / `...NoOtherwise` | §5 |
| `testFailedCallRevertsAndKeepsTheNonce` | target reverts → whole `execute` reverts, nonce still 0 |
| `testReceivesHbar` | plain transfer in works |
| `testAssociatesUsdc` / `testAssociationFailureReverts` | mock at `0x167` returns 22 / something else |
| `testRejectsBadKeyLength`, `testRejectsZeroVerifier` | constructor checks |

**One end-to-end test with a real signature** (Claude adds it): deploy the real `SlhDsaStepVerifier`, put the
`AgentAccount` at a fixed address with `deployCodeTo`, run a real noble signature (made by `agents/`) through
`start` / `resume`, then `execute` it. This proves the JS message format matches `messageOf` byte for byte.

## 9. Check

```bash
cd contract
forge build
forge test
forge fmt --check
```

## 10. Verified at the stop

- [x] `forge test` passes: 59 tests (24 `AgentAccountTest`, 4 `AgentAccountNobleTest`, and the 31 from checkpoints 2–3).
- [x] A reused nonce, a different chain id, another account with the same key, and any changed target, value or data
      are all rejected.
- [x] An `execute` signature can't be used as an ERC-1271 signature, and the other way round.
- [x] A failed call leaves the nonce unchanged, and a signed call can't call back into the account (`nonReentrant`).
- [x] `messageOf` in Solidity and `executeMessage` in JS give the same bytes, and two real noble signatures run
      through the real step verifier (4 + 3 layers) and execute: 1 HBAR sent, then a contract call.

Deploying to Hedera and moving real USDC is checkpoint 6.

## 11. What was built

| File | What |
|---|---|
| `contract/src/AgentAccount.sol` | the wallet (§7). Uses OZ `ReentrancyGuard` and `IERC1271` |
| `contract/test/unit/AgentAccountTest.t.sol` | 24 unit tests with a mock verifier and a mock HTS at `0x167` |
| `contract/test/integration/AgentAccountNobleTest.t.sol` | 4 tests with real signatures and the real step verifier |
| `contract/test/utils/AccountMocks.sol` | `MockStepVerifier`, `MockHts`, `Recorder`, `Reenterer` |
| `contract/test/fixtures/noble-account.json` | two signed calls for the fixed account `0x…0a6e17` on chain 31337 |
| `agents/src/account/message.ts` (+ test) | `executeMessage(call)`, `CTX_EXECUTE`, `CTX_ERC1271`: what the agent signs |
| `agents/src/account/writeAccountFixture.ts` | regenerates the fixture |

**Two notes from writing it.**
- The raw `target.call` is used on purpose, not OZ `Address.functionCallWithValue`: that helper reverts when the
  target has no code and returns nothing, which would block plain HBAR transfers to ordinary accounts.
- Whether HTS lets a contract associate itself **from its constructor** on Hedera is checked live at checkpoint 6.
  If not, association moves to a separate signed `execute` call to `0x167`.

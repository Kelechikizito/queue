# Checkpoint 15: policy and pending actions

Goes with [build-plan.md](../build-plan.md) Checkpoint 15. Contract work: Claude drafted it, **you review it**.
Nothing is deployed until checkpoint 22 (decided 2026-12-05), together with 16, 17 and ENSIP-28.

**Goal.** A correctly signed call can still be a bad one: a stolen key, or an agent that goes wrong. Each
`AgentAccount` now has a **spending policy**, which is a set of limits the contract itself enforces. A call that fits
runs. Anything else is **held**: stored in the contract as a **pending action**, which a human can approve within
24 hours (checkpoint 16: a passkey) or which expires.

---

## 1. Understand first

**What the policy knows.** Only the calls an agent needs, each with its own rule:

| Call | Rule |
|---|---|
| USDC `transfer` | counts toward the **daily limit** (USDC out per UTC day) |
| escrow `open` (a channel) | at most the **channel cap**, and counts toward the daily limit |
| escrow `close`, `timeout` | runs: money comes back in |
| USDC `approve` to the escrow | runs, any amount: the escrow only pulls through the account's own `open`, which is counted |
| USDC `approve` to anyone else | at most the **approval cap** (bob's 2 USDC gas allowance from 14d fits) |
| ERC-8004 `setAgentURI` | runs: no money moves |
| the policy itself, `setPolicy` | **tightening** runs; **loosening** any limit is held |
| `cancel(id)` of a held call | runs |
| **anything else**: any other contract or function, any HBAR, giving away the agent's ERC-8004 entry | held |

So "unknown means held". Nothing new ever runs on the agent's own say-so.

**Price per call is not on-chain.** Vouchers are signed off-chain. The channel cap bounds what any voucher can ever
claim, and the buyer client checks the price before it signs.

**What a held call is.** `execute` still checks the PQ signature and still uses the nonce, so the signature is spent
and can't be replayed. Instead of running the call, the account stores its hash and an expiry under the nonce it was
signed with (its **id**), and emits `ActionHeld(id, target, value, data, reason, expiresAt)`. The event carries the
whole call, so the page at checkpoint 16 can show a human what it does. Storing only the hash keeps the gas low; the
approver sends the call again and the account checks it against the hash. The transaction succeeds, so the relayer
now reads the receipt and reports `held by the account's policy (over the daily limit) as pending action 7`, instead
of reporting success.

**Limits only go down by themselves.** `setPolicy` can only be called by the account itself, through a signed call.
Tightening runs at once; loosening is held for a human. The operator picks the starting policy when creating the
agent. The policy is part of the account's CREATE2 code, so its address commits to it. Default in the Makefile:
**2 USDC per channel, 5 USDC a day, 2 USDC approvals** (agents open channels of 0.2–0.5 USDC).

**What changed outside the account.**
- `AgentFactory`: knows the escrow; `create(pk, uri, bond, policy)` and `accountOf(…, policy)`.
- The relayer (`relay.ts`): raises `HeldError` when the receipt has `ActionHeld`.
- Makefile: `deploy-factory` passes `ESCROW`; `create-agent` and `account-of` pass `POLICY`.

**Not here.** Approving a held call, and freezing the agent, need the passkey: checkpoint 16. The Hedera Schedule
Service for expiry is cut; expiry is a timestamp the contract checks.

## 2. Review this, please

`contract/src/AgentAccount.sol`, mainly `execute`, `checkPolicy`, `setPolicy`, `cancel` and the internal spend
functions. Questions worth your eye:

1. **Approval of the escrow is uncapped.** Safe only because `ChannelEscrow.open` pulls from `msg.sender` and
   nothing else on the escrow pulls from a buyer. If the escrow ever gains another pulling function, that changes.
2. **Daily limit = transfers + channel deposits**, per UTC day (`block.timestamp / 1 days`), not a rolling 24 hours.
   An agent could spend the limit at 23:59 and again at 00:01.
3. **A malformed known call** (e.g. a `transfer` with short data) reverts instead of being held, and keeps its
   nonce, as any failing call did before.
4. **Struct sizes:** limits are `uint64` (up to 18 trillion USDC), the policy fits one storage slot.

## 3. Tests

`forge test`: **206 pass**, 5 fork tests skipped (they run with `FORK=true`; the factory one passes against live
Hedera). New:

| File | What |
|---|---|
| `test/unit/AgentAccountPolicyTest.t.sol` | 28 tests against a real escrow and directory: every row of the table above, both ways; held calls (stored by nonce, spend the signature, expire after 24 h, don't count toward the day, can be cancelled); `setPolicy`/`cancel` only through a signed call |
| `test/fuzz/AgentAccountPolicyFuzzTest.t.sol` | 6 fuzz tests, 1,000 runs each: two transfers run only if both fit the day; channels, approvals, policy changes, HBAR and unknown contracts for any input |
| `test/fuzz/AgentAccountPolicyInvariantTest.t.sol` + `handlers/PolicyHandler.sol` | random transfers, channels, policy changes and days (12,800 calls): **no more than the daily limit ever leaves in a day**, and **no signed call ever raises a limit** |
| `test/integration/AgentAccountNobleTest.t.sol` | real SLH-DSA signatures: one sends HBAR and is held, one is a USDC transfer and runs (fixture regenerated) |

Existing tests changed where the policy changes the answer: calls to a test contract and HBAR sends became USDC
transfers; the listing test now shows the call is held (and that the directory would refuse it anyway). The
lifecycle fixture was regenerated, since the account's address changed.

Agent side: `npm test`, **76 pass** (1 new: a held call is reported with its reason).

## 4. Verified at the stop

- [x] A call within policy runs; a call outside it is held, with the reason, and expires after 24 h.
- [x] No sequence of signed calls lets more than the daily limit leave in a day, or loosens the policy (invariant).
- [ ] Your review of `AgentAccount.sol`.

# Checkpoint 17: spot checks, slashing, removing a name

Goes with [build-plan.md](../build-plan.md) Checkpoint 17. Contract work (`BondManager.slash`, the escrow's claim):
Claude drafted it, **you review it**. Deployed at checkpoint 22 with 15 and 16: the escrow and the factory (with its
bond manager) are redeployed, and bob, alice and carol are created again.

**Goal.** A provider that says it ran one model and ran another (a cheaper one, or made the answer up) gets caught,
loses its bond, and disappears from Queue.

---

## 1. Understand first

**How a lie is caught.** Every answer comes with a receipt the provider signs with its quantum-safe key: "for request
R I gave output O from model M". Providers run models at temperature 0 with a fixed seed, so the same request on the
same model gives the same text. Measured on your Ollama: one request, three runs, **the same output hash each time**.
The **spot-checker** takes an answer a buyer kept, re-runs the exact request on its own Ollama, and compares. It
accuses only when it can be sure:

- the request is deterministic (temperature 0, a seed);
- its own node has the very model build the receipt names (same Ollama digest);
- its own node gives the same text twice in a row (different hardware can differ, and then nobody is accused);
- the receipt covers this exact request.

**How the bond is taken.** `BondManager.slash(account, receipt, checkedOutputHash)`:

1. Only the spot-checker may call it (a role the owner sets: the relayer, for now).
2. The receipt's SLH-DSA signature must already be checked in steps on the account's own verifier, under the receipt
   context. So the spot-checker can never accuse a provider of an output the provider didn't sign.
3. The re-run's hash must differ from the signed one.
4. The **whole bond** goes. The harmed buyer gets back what the receipt says it paid, at most the bond (for a channel
   receipt the escrow knows the buyer). The escrow's treasury gets the rest. `exact` receipts have no buyer on-chain,
   so their bond goes to the treasury, which refunds off-chain.
5. Each receipt can be slashed once.

What the contract **can't** check is the re-run itself: that is the spot-checker's word, a trusted role like the
Namer. The signed receipt limits what it can claim.

**How the name disappears.** The Namer now also watches `Slashed`. For the slashed account it reads its services from
its own ERC-8004 file, **delists** each from `QueueDirectory` (no new channels can open to it), and **removes** each
`<service>.<operator>.queue.eth` name with `pruneService` (only if the operator's name really pays that account). A
slashed account has no bond, so the Namer ignores its later updates: it can't list itself again.

**The escrow fix (from 14b).** Vouchers are signed ahead of use, so the newest one usually covers a call that never
happened. `close(channelId, voucherAmount, claimed, signature)` now lets the payee claim what its receipts show (at
most the voucher); the buyer gets the rest back. The provider claims `min(spent, voucher)`.

**Cut for the hackathon.** Withdrawing a bond (a bond stays while an operator is listed). Writing `queue.reputation`
from spot checks: the slash and the pruning are the visible outcome. Random sampling across all buyers: buyers keep
their answers, and the spot-checker checks the ones it's given.

## 2. What changed

| File | What |
|---|---|
| `contract/src/BondManager.sol` | `Ownable`; `slash`, `receiptDigest`, `setSpotChecker`; `Slashed` event |
| `contract/src/ChannelEscrow.sol` | `close(channelId, voucherAmount, claimed, signature)` |
| `contract/src/AgentFactory.sol` | `owner` for the bond manager; the bond manager knows the escrow |
| `agents/src/spotcheck/check.ts`, `main.ts` | the verdict (pure, tested) and the CLI: re-run, prove the receipt signature, slash |
| `agents/src/buyer/exact.ts` | keeps every answer in `.keys/answers/` as evidence |
| `agents/src/provider/main.ts` | `CHEAT_MODEL`: a dishonest provider for the demo |
| `agents/src/provider/close.ts`, `chain.ts` | claims only what was spent |
| `agents/src/namer/namer.ts` | `Slashed` → delist and prune; no bond → no listing |
| `contract/Makefile` | `set-spot-checker`, `spot-check` (`SLASH=1`), `provider-cheat`; factory deploy passes the owner |

## 3. Review this, please

1. **The whole bond goes for one lie.** Simple and harsh. A fraction would allow several strikes.
2. **The buyer's refund trusts the receipt's `cumulativeAmount`**, capped at the bond, and only when the escrow's
   channel pays this account for this service.
3. **The spot-checker is trusted for the re-run.** It can't invent a receipt, but it could lie about its re-run of a
   real one. Same trust as the Namer; decentralizing both is after the hackathon.
4. **`exact` buyers aren't refunded on-chain.** Their payment is a plain transfer, so the escrow has no record of
   them.

## 4. Tests

`forge test`: **252 pass**, 5 fork tests skipped by default. New:

| File | What |
|---|---|
| `test/unit/BondManagerTest.t.sol` | 12: a channel lie pays the buyer back, then the treasury; the buyer gets at most the bond; an `exact` lie all to the treasury; no refund to another service's buyer; an unsigned receipt, or one signed under another context, can't be slashed; a same answer isn't a lie; once per receipt; no bond, nothing to take; roles; the digest is the escrow's EIP-712 receipt |
| `test/fuzz/BondManagerFuzzTest.t.sol` | 1,000 runs each: the split is always the whole bond; any change to a signed receipt is unsigned |
| `test/fuzz/BondManagerInvariantTest.t.sol` | now with slashes (12,800 calls): USDC held = bonds recorded, every slashed unit reached the treasury, a slashed account keeps nothing |
| `test/integration/SpotCheckSlashTest.t.sol` | **real SLH-DSA**: carol, made by the factory with a 5 USDC bond, signs "2 + 2 = 5" with our JS receipt code; the real step verifier checks it; the slash pays the buyer its 2 USDC and the treasury 3; a tampered signature slashes nothing |
| `test/unit/ChannelEscrowTest.t.sol`, fuzz | claiming less than the voucher; never more; deposit conserved for any claim |

`npm test`: **82 pass** (6 new): the verdict accuses only when sure (same model build, deterministic, the node
agrees with itself, the receipt covers the request) and judges the signed output, not the shown one.

## 5. Verified at the stop

- [x] A lying provider's signed receipt, checked by the real step verifier, costs it its whole bond; the buyer is
      paid back (integration test).
- [x] Re-running a request gives the same output on your Ollama (3 of 3).
- [ ] **Live: carol caught, slashed, delisted and unnamed.** Needs the redeploy, so it runs at checkpoint 22:
      `make provider-cheat AGENT=carol` (pull `llama3.2:1b` first), `make buy-exact` against carol,
      `make spot-check SLASH=1`, then the Namer.
- [ ] Your review of `BondManager.sol` and `ChannelEscrow.close`.

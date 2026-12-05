# Checkpoint 16: passkey approve and freeze

Goes with [build-plan.md](../build-plan.md) Checkpoint 16. Contract work: Claude drafted it, **you review it**.
Deployed at checkpoint 22 with 15 and 17. The page a human uses (enroll a passkey, see held calls, approve, freeze)
is part of the app at checkpoint 18.

**Goal.** Checkpoint 15 holds any call outside the policy. Now a human can act on it: **approve** or **reject** it,
**freeze** the agent, or **tighten** a limit, using a **passkey** (the fingerprint, face or PIN login built into a
phone or laptop, standardized as WebAuthn).

---

## 1. Understand first

**Why a passkey can't move money by itself.** A passkey signs with P-256, an elliptic curve that a quantum computer
could break, which is the very thing the agent's SLH-DSA key protects against. So the passkey only ever adds a
**second** yes: it approves a call the agent's PQ key already signed, or it makes the agent stricter. Someone who
broke the passkey could freeze the agent or approve calls the agent asked for, but could never write a new one.

| The passkey alone can | It needs the agent's PQ key too for |
|---|---|
| approve or reject a held call | loosening any limit (a signed `setPolicy`, held, then approved) |
| freeze the agent (every signed call is held) | unfreezing (a signed `unfreeze`, held like everything while frozen, then approved) |
| tighten a limit (`tighten`) | changing or removing the passkey (a signed `setGuardian`, always held) |

The plan's waiting period for loosening is cut, as decided: both keys together are enough.

**The guardian** is the passkey's public key (x, y), set when the operator creates the agent (Makefile `GUARDIAN`,
zero for none). The contract checks it is a real point on the curve. **With no guardian**, nothing can approve a held
call: it can only expire or be cancelled, and the policy can only get stricter.

**What the passkey signs.** A 32-byte challenge, `passkeyChallenge(op, subject)` = keccak256 of the chain, the
account, the action (`OP_APPROVE`, `OP_REJECT`, `OP_FREEZE`, `OP_TIGHTEN`), what it applies to, and a **guardian
nonce**:
- approve/reject: the held call's id and hash, so an approval fits one call only;
- freeze: nothing;
- tighten: the new policy.

The nonce goes up after every passkey action, so each passkey signature works once. An old freeze can't be replayed
after an unfreeze. The browser wraps the challenge in WebAuthn's JSON, and OpenZeppelin's `WebAuthn.verify` checks
it, with the user-verified flag (fingerprint, face or PIN) required.

**An approved call** must be exactly the held one (same hash) and not expired. It runs even past the day's limit (a
human said yes), and it counts toward the day's spend. Anyone may send the approval; the relayer will.

**Cost.** Hedera has no P-256 shortcut (the RIP-7212 precompile), so the check runs in plain Solidity: **~495k gas
per approval, ~422k per tighten** in Foundry. That matches the ~390k per P-256 check measured on Hedera at the
start, so roughly 3 HBAR (~$0.15) each. Only exceptions pay it. The account grew from 5.3 KB to 14.1 KB of code
(limit 24 KB), and creating one now takes ~3.3M gas instead of ~1.5M (`create-agent` sends 6M).

## 2. What changed

| File | What |
|---|---|
| `contract/src/AgentAccount.sol` | `Guardian`; `approve`, `reject`, `freeze`, `tighten`; `setGuardian`, `unfreeze` (signed calls, always or effectively held); `passkeyChallenge`; holds `Frozen` and `ChangesGuardian`; `SafeCast` on the day's spend |
| `contract/src/AgentFactory.sol` | `create(…, policy, guardian)`, `accountOf(…, policy, guardian)` |
| `contract/Makefile` | `GUARDIAN`; `create-agent` gas 6M |
| `agents/src/relayer/relay.ts` | the two new hold reasons |

## 3. Review this, please

1. **`approve` skips the policy.** Intended: the human is the policy for that call. It still counts toward the day.
2. **A passkey can freeze at will.** A stolen passkey could freeze the agent (denial of service, no loss of money).
   Unfreezing needs both keys.
3. **The relying party isn't checked.** OpenZeppelin's `WebAuthn` doesn't check which website the passkey belongs
   to (`rpIdHash`) or the origin. That's safe because the account trusts exactly one public key, and that key only
   signs for our site.
4. **Approving while frozen works**, so a human can let one call through without unfreezing.

## 4. Tests

`forge test`: **232 pass**, 5 fork tests skipped by default; the factory fork test passes against live Hedera. Passkey
signatures are real P-256 WebAuthn assertions shaped like a browser's (`test/utils/Passkeys.sol`, made with Foundry's
`signP256`).

| File | What |
|---|---|
| `test/unit/AgentAccountGuardianTest.t.sol` | 21: approve runs only the held call, once, before expiry, only from the guardian, only with user verification; one call's approval can't approve another; reject; a reject signature can't approve; freeze holds everything, approving still works, unfreeze needs both keys, an old freeze can't be replayed; tighten alone, loosen only with both, change the guardian only with the current one; a bad key is refused |
| `test/fuzz/AgentAccountGuardianFuzzTest.t.sol` | 1,000 runs each: any other P-256 key fails; any other challenge fails; the challenge binds the chain |
| `test/fuzz/AgentAccountPolicyInvariantTest.t.sol` | now with passkey approvals and freezes in the mix (12,800 calls): the agent's own calls never pass the day's limit, only an approved call raises a limit, nothing the agent signs runs while frozen |
| `test/integration/PasskeyApprovalTest.t.sol` | through the real factory, escrow and directory: a 50 USDC channel (cap 2) is held, approved with a passkey, opened and settled; **a stolen PQ key loses at most one day's limit (5 USDC)**, then the human rejects the rest and freezes the agent, and the thief can't unfreeze it |

Agent side: `npm test`, 76 pass.

## 5. Verified at the stop

- [x] A held call runs only with the guardian's passkey, once, as signed.
- [x] Freeze stops every signed call; unfreezing and loosening need the passkey and the PQ key together.
- [x] A stolen PQ key loses at most a day's limit before the human acts (integration test).
- [ ] Your review of `AgentAccount.sol`.

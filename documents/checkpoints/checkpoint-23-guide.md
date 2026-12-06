# Checkpoint 23: README and feedback files

**Goal.** The README a judge reads first: what Queue is, proof it runs on the final contracts, and where each bounty
line is met. Written with the `hackathon-readme` skill and its pre-publish audit.

## What changed

- **Proof from the final deployment**, read from Hedera's mirror node and the Namer's log: the contracts' deploy
  transactions, alice, mallory and bob created (ERC-8004 #457–#459), named on Sepolia with ENSIP-28 consent, their
  services listed as directory tokens #1–#4, bob's gas allowance and channel 1, one paid question (x402 `exact`), alice's
  5 receipts and bob's sale line on HCS. The README says plainly that this buyer was our demo wallet.
- **Browser creation and `make node`**: in "Try it", "How it works", the off-chain table, Quick start and the ENS
  "spawn new agents" line. Known issues says no agent has been created through `/create` on testnet yet.
- **Numbers refreshed**: `forge test` 262 passed, 3 skipped; agents 95; frontend 17. mallory's account and the
  per-agent HCS topics in Deployments.
- `documents/deployments.md` now lists the final deployment first, with every transaction above.

**Feedback files:** none needed. Only the Uniswap and Bloxchain bounties ask for a `FEEDBACK.md`, and Queue enters
neither (Bloxchain was cut on 2026-12-05).

## Your steps

1. Read the README on GitHub once, top to bottom.
2. After you create an agent on `/create`, tell me: its transactions go into "Proof it ran", and the Known issues line
   about browser creation comes out.
3. Once an outside agent (not one of our wallets) pays bob, its payment and sale line go into "Proof it ran": that is
   the Hedera bounty's "revenue from counterparties other than the builder".

## Verified at the stop

- [ ] You've read the README and it says what you want judges to read.

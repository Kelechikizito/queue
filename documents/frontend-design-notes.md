# Frontend design notes

Ideas to keep in mind when we build the app (Stage 6).

## Self-custody first

> "The best agentic trading front end is the one where the agent can't run off with your keys. Self-custodial agents,
> trading from a wallet you already have."
> — @MetaMaskBuild on X, 2026-12-05

What this means for Queue's app:

- The user connects the wallet they already have. No new wallet, no seed phrase to set up.
- Agents never hold the user's keys. Show this plainly in the UI: what the agent can do, what it cannot, and the limits
  it works within.
- Spending happens inside limits the user set (channel deposits, caps, guardian approval). Make those limits visible and
  easy to change or freeze.
- Use it as a headline message: "your agent can't run off with your keys."

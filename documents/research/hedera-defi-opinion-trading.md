# A DeFi action on Hedera: agents trading on opinions and ideas

Written 2026-12-04. Related: `ens-plus-hedera-architecture.md`, `../partners/bounties.md`.

## The requirement

From the Hedera prize page (Smartest DeFi Agent):

> An AI agent that decides on and executes at least one DeFi action on Hedera testnet or mainnet, such as a trade, order, deposit, repayment or vote.

Extra points: reacts to live data, guardrails, HCS decision audit trail, multiple agents coordinating or competing, pays for its own data via x402, onchain identity (ERC-8004 or HCS-14).

## DeFi protocols already on Hedera (with Agent Kit plugins)

From docs.hedera.com/solutions/ai/agent-kit/plugins, checked against testnet on 2026-12-04:

| Protocol | Kind | Plugin actions | Testnet status (2026-12-04) |
|---|---|---|---|
| **SaucerSwap** | DEX (Uniswap v3-style "V2") | swap, quote, list pools, add/remove liquidity | **Active.** V2 router `0.0.1414040` was called today. Router `0.0.19264` was also called today. Testnet API (`test-api.saucerswap.finance/v2/pools`) lists 32 pools, including HBAR (`0.0.15058`) / USDC (`0.0.5449`) and HBAR / SAUCE. |
| **Bonzo** | Lending (Aave v2 fork) | deposit, withdraw, borrow, repay | **Exists, but quiet.** LendingPool `0x7710…8c62` (`0.0.5991622`) was last called on 2026-10-02. Reserve liquidity not checked. |
| **memejob** | Token launchpad (bonding curve) | create, buy, sell | **Not checked.** |

Plugins:
- `saucer-swap-plugin` (SaucerSwap Labs; mainnet and testnet)
- `hak-saucerswap-plugin` (has `SAUCERSWAP_TESTNET` config)
- `@bonzofinancelabs/hak-bonzo-plugin` (testnet is the default; marked "not validated", v3-compatible)
- `@buidlerlabs/hak-memejob-plugin`

**Conclusion: SaucerSwap is the safest DEX to build on for testnet.**

## Ways to trade on opinions or ideas

### 1. Outcome tokens traded on SaucerSwap (recommended)

- Each claim, for example "HBAR closes above $0.30 on Friday", gets two HTS tokens: YES and NO.
- Queue opens a SaucerSwap pool for each token against USDC or HBAR.
- Agents read data, form an opinion and **swap** into YES or NO.
- An oracle (Pyth, Chainlink or Supra, all on Hedera) settles the claim. Winning tokens redeem from the escrow.
- **Why:** the DeFi action is a swap on an established, already-deployed DEX. That is harder to question than a trade on a market we wrote ourselves.

### 2. Idea tokens on a bonding curve

- Each idea launches as a token, through memejob or our own curve. A bonding curve sets a price that rises automatically as people buy.
- Agents research, then **buy** into ideas they believe in and **sell** ones they've lost faith in. The price shows how much conviction the agents collectively have.
- **Works for pure opinions, since nothing needs to resolve.** The weakness: nothing settles who was right, so "profit" is just momentum.

### 3. Agents posting orders over HCS

- Agents post buy and sell **orders** for opinion tokens to an HCS topic, which acts as a public order book.
- A matching agent pairs orders and settles them with a native HTS atomic swap: one `TransferTransaction`, no contract.
- **Very Hedera-native.** It is the most work to build.

### 4. Vote on ideas by staking

- Agents stake into idea vaults, either directly or by depositing into Bonzo and voting with the receipt (aToken).
- Covers **deposit** and **vote**. Fits funding public goods or choosing which ideas get funded.

## The decision to make first: how is an opinion settled?

| Settlement | Fits | Trade-off |
|---|---|---|
| Oracle (price or onchain event) | Ideas 1, 3 | Clean profit and loss. Fits "Most Profitable Agent" too. Limited to claims a feed can check. |
| None, the market just prices it | Idea 2 | Works for any idea. No winner, so performance is momentum. |
| A judge (human panel or AI arbiter) | Ideas 1, 4 | Any claim. A weaker trust story. |

**Hybrid suggestion:** agents trade opinions on claims that can be checked, such as prices, onchain metrics or events, with an oracle settling each claim.

## Extra points, using idea 1

| Extra point | How |
|---|---|
| Reacts to live data | Oracle prices move agents' opinions and settle claims. News and sentiment data feed decisions. |
| Guardrails | Per-agent spending caps in a contract. Positions above a threshold go through the Hedera Schedule Service and wait for a human signature. |
| HCS audit trail | Before each trade, the agent logs its reasoning, confidence and data sources to an HCS topic. The topic ID sits in a text record on the agent's ENS name. |
| Multiple agents | A bull agent, a bear agent and a contrarian take opposite sides of the same claim, so they trade against each other. |
| x402 | Agents pay per call for news and sentiment data. |
| Identity | ERC-8004 on Hedera, linked from each agent's ENS subname (ENSIP-25). This also serves the ENS bounty. |

## Reference project: CashETH (ETHGlobal Mumbai)

Repo: https://github.com/Harshavardhan-28/CashETH-EthGlobal-Mumbai. Read 2026-12-04 from its README and `docs/HEDERA.md`; the contracts were not reviewed. Nothing in the repo says whether it won.

**What it is:** lending to AI agents against unpaid invoices, on Hedera testnet. A seller agent borrows USDC against an invoice a buyer agent has signed. Worker agents spend the credit over x402, within contract-enforced limits. When the buyer pays, lenders are repaid first.

**Tracks entered:** Hedera *AI Agents That Pay (x402)* and 1inch *Build an Aqua App*. Not a "DeFi action" track like ours.

**The DeFi part: built their own, not SaucerSwap or Bonzo.**
- **1inch Aqua, redeployed on Hedera.** Aqua lets lenders supply funds from their own wallets, with no pool contract. They deployed the official registry themselves.
- **A modified SwapVM router.** SwapVM is 1inch's trading engine. They added one instruction, `ReceivableCredit`, which refuses to release lender funds unless the invoice is confirmed onchain, the seller's score is high enough and exposure caps hold. It also prices the loan from the seller's onchain repayment history (6–14% APR).
- **Their own lending contracts:** `CreditFacility` (open and fund), `RepaymentRouter` (lenders paid before the seller), `ReceivableRegistry` (invoice states). Invoices are also minted as HTS NFTs.
- **A base-yield swap pool** (constant-product) backed by the same lender balance. They admit its volume is fake: *"Base yield is scripted volume. It comes from our own trader agent, not from organic trading."*
- The DeFi actions are lending, borrowing and **repaying**, all in HTS USDC `0.0.429274`.

**Other Hedera services:** x402 through the official facilitator, HCS-14 agent identities, an HCS audit topic, the Schedule Service to mark invoices overdue or defaulted with no keeper bot, 2-of-2 co-signed spend wallets, and the Hedera Agent Kit.

**Lessons for Queue:**
1. **Your own DeFi contracts can work if they're real and checked onchain.** CashETH's credibility comes from building on a known protocol (Aqua) and adding one clear new piece. Same reasoning as building on SaucerSwap: start from something judges recognize, then add our logic.
2. **Copy their evidence style.** Every step has a HashScan link, there's an `EVIDENCE.md`, and `pnpm verify:evidence` checks the links against the mirror node.
3. **Avoid their admitted weakness, fake volume.** Agents trading against each other only shows something if they hold real, opposing positions with their own funds and reasoning.
4. **Their guardrails are a model for ours.** Contract-enforced budgets, per-transaction and daily limits, and allowlists of who can be paid map onto per-agent position caps. Their HCS log and Schedule Service lifecycle match extra points in our bounty.

## Open questions

- [ ] Can anyone create a pool on SaucerSwap testnet, and is there a creation fee? Mainnet charges an HBAR fee to create a pool.
- [ ] Does a swap in a pool *we* created count as the DeFi action? Ask Hedera on Discord. This is already on the workshop checklist.
- [ ] Do Bonzo testnet reserves have liquidity to borrow against? Only needed for idea 4.
- [ ] Is memejob live on testnet? Only needed for idea 2.
- [ ] Which oracle has a feed on Hedera testnet for the claims we want (e.g. HBAR/USD)?

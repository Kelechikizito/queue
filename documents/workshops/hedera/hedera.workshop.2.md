# Building with AI on Hedera: Tools and Bounty Q&A

> **Speaker:** Not named in the transcript (answers as a Hedera bounty judge)
> **Host:** "Anna" (as transcribed)
> **Length:** 28+ min (~13 min talk + Q&A). The transcript stops mid-answer at 28:32
> **Focus:** Hedera Skills, Docs MCP, Scaffold HBAR, Hedera Harness, and how the agent tracks will be judged

Raw transcript: `hedera.workshop.2.raw.md`

---

## ⚡ Act on these first

The talk mentions no whitelists or access forms. These affect how you plan.

| What | Why | How |
| --- | --- | --- |
| **Find outside customers** | To win Most Profitable Agent, real external revenue is very likely needed | Start early; own-wallet and related-account payments get spotted |
| **Choose testnet or mainnet** | Testnet is the minimum, but there is "bias towards" mainnet | Decide before building |
| **Use the hackathon skills** | PRD creator for ideation; submission validator reflects what judges look at | `hackathon-helper` plugin, already installed in Queue |

---

## TL;DR

- Four tools, from minimal to hands-off: **Skills → Docs MCP → Scaffold HBAR → Harness**.
- **Most Profitable Agent** is not won on volume alone. Judges check for gaming and whether the business makes sense.
- **Aim for real revenue.** Assume competitors will have it.
- **Smartest DeFi Agent:** novelty stands out, not a port of something from another chain.
- **Multi-chain is fine** if Hedera plays an important role.
- The speaker said work **need not be DeFi**, but the prize page requires a DeFi action. See section 9.

---

## 1. Hedera Skills

_(1:31 – 3:35)_

The starting point recommended to everybody. Repo: `hedera-dev/hedera-skills`.

| Agent | Install with |
| --- | --- |
| Claude Code | The Claude Code CLI |
| Any other | `npx skills` |

Covers CCIP, Chainlink, Agent Kit plugins, schedule service, token service, x402, and more. Two are hackathon-specific:

- **Hackathon PRD creator** for ideation
- **Submission validator**, with indicative guidance on strengths, weaknesses and presentation

> You don't need every skill. If unsure, clone the repo and ask your agent which ones are relevant. _(14:27 – 15:39)_

---

## 2. Hedera Docs MCP

_(3:35 – 5:24)_

Lets your coding agent search the Hedera docs.

- Add **`.md`** to any docs page for its markdown version
- **`llms.txt`** tells an agent how to navigate the docs
- Blog posts also work with **`.md`**

---

## 3. Scaffold HBAR

_(5:24 – 9:49)_

A new CLI: `npx scaffold-hbar@latest` (as spoken; confirm the package name).

- **Includes:** Hedera Skills, Docs MCP, wallet connect, components and hooks
- **Generates:** a Next.js app with smart contracts in Foundry or Hardhat
- **Asks for:** template, skills, network, package manager
- **Testnet HBAR:** top up free at the portal

| Templates | Detail |
| --- | --- |
| Starter | About five or six built in |
| Community | Pass a GitHub repo URL; includes past bounty winners |
| **Hedera finance** | DeFi and institutional: bond payments, DvP, collateral mobility. The site lists **17 templates in total**. Called particularly relevant to some prizes |

---

## 4. Hedera Harness

_(9:49 – 12:02)_

Builds an app from a spec using Claude Code. Works with a **Max subscription**, detected automatically _(13:23)_.

```
Spec / PRD ──▶ Generator (writes code)
                   ▲        │
          feedback │        ▼
               Evaluator (writes no code; clicks through the app with Playwright CLI)
```

Runs may take 30 minutes to two hours, depending on scope.

---

## 5. Which Tool to Use

_(12:02 – 12:54)_

| Tool | Level of automation |
| --- | --- |
| Skills | Most minimal |
| Docs MCP | Adds docs search |
| Scaffold HBAR | Templates, plus Skills and MCP. The speaker's personal recommendation |
| Harness | Most hands-off |

---

## 6. Most Profitable Agent: How It's Judged

_(17:27 – 21:13, 26:12 – 27:44)_

- Winners will **demonstrate external revenue**
- **Highest volume or inbound revenue does not automatically win**
- Judges look at **related accounts** and **transaction timing**
- The business must **make sense technically**. A poor business case making lots of money suggests gaming
- **Mainnet** is a plus and harder to game
- **Trading real tokens on DeFi protocols** also counts as profitability, and is harder to game

> The speaker guessed around 50 entrants, and called it very likely that the $4,000 winner has real revenue. It is _"not going to be an easy track."_

---

## 7. Smartest DeFi Agent: What Stands Out

_(22:20 – 24:14)_

- ✅ **Novelty:** something possible only because of AI and agentic reasoning
- ✅ A blockchain platform using AI, or an AI platform using blockchain
- ✅ Big, open-ended ideas
- ❌ A reskin of existing functionality
- ❌ A port from another chain, such as Solana

---

## 8. Q&A

**Q: Must DeFi agents use Hedera protocols?** _(15:44)_

No. Multi-chain and bridging are fine if **Hedera plays an important role**. Example: the **Hedera Schedule Service** as an onchain cron job that triggers Chainlink CCIP to act on another chain.

---

**Q: Testnet or mainnet?** _(21:13)_

Testnet is the minimum. Mainnet is a good signal, particularly for Most Profitable Agent.

---

**Q: Must agents be DeFi, or can they serve other domains or be agent infrastructure?** _(24:14)_

The speaker said that should be fine for either agent track, if agents and a Hedera component are involved.

---

**Q: Can we build agent builders or products around agents?** _(25:09)_

Yes, but an agent should still be part of the showcase.

---

**Q: Is a working demonstration enough, or is real revenue expected?** _(26:12)_

Aim for real revenue. You are competing with people who will have it.

---

**Q: Can we deploy to mainnet with paper trades?** _(27:56)_

Yes, but judges expect to detect it, and real activity has the edge.

---

## 9. What This Means for Queue

_Not from the talk. Compared with `documents/partners/bounties.md` and our setup._

| Topic | Note |
| --- | --- |
| **DeFi requirement conflict** | The prize page requires at least one DeFi action on Hedera for Smartest DeFi Agent. The speaker was looser. **Follow the written rule unless Hedera confirms otherwise** |
| **Own-wallet payments** | The prize page says they do not count. That matches the judging described here |
| **Tooling** | Eight of the marketplace's nine plugins (not `hiero-cli`) and the Docs MCP are installed. The speaker advises using only what is relevant |
| **Scaffold HBAR** | `frontend/` is already a Next.js app, so decide early whether to start over from a template |
| **Schedule Service** | Possible differentiator: agents that act on an onchain schedule |

**Checklist** (ours):

- [ ] Ask Hedera on Discord about the DeFi requirement
- [ ] Decide between testnet and mainnet
- [ ] List outside customers or other teams' agents
- [ ] Run the PRD creator at the start and the submission validator before submitting

---

## 10. Links & Support

| Resource | Where |
| --- | --- |
| Hedera Skills | https://github.com/hedera-dev/hedera-skills |
| Docs MCP | https://docs.hedera.com/mcp (from our setup) |
| Scaffold HBAR | https://docs.hedera.com/solutions/tools/scaffold-hbar (from the prize page) |
| Discord | https://hedera.com/discord (from the prize page) |
| Harness, template and blog links | Posted in the session chat, not in the transcript |

---

## Transcription Notes

Cleaned from an auto-generated transcript. Corrections applied: _Hideera / Hadira / Hideira_ → **Hedera**, _scaffold HR / har / hari_ → **Scaffold HBAR**, _h bar_ → **HBAR**, _MPX_ → **npx**, _X42_ → **x402**, _docp_ → **Docs MCP**, _llm's.ext_ → **llms.txt**, _playright_ → **Playwright**, _clawed code_ → **Claude Code**, _mainet_ → **mainnet**, _paper traits_ → **paper trades**, _gained_ → **gamed**, _Salana_ → **Solana**, _XLR_ → probably **Axelar**.

Items worth verifying:

- **Speaker name and date** are not in the transcript.
- **Exact commands and package names** are as spoken.
- **Entrant count** was a guess, and judging comments were informal. The prize page is the written rule.
- One question, about scaling up and end goals (21:54), was not answered in this transcript.

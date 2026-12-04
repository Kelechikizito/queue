# AI Agents That Earn, Pay and Trust: Hedera Workshop

> **Speaker:** Not named in the transcript (presents Hedera's x402 implementation as "our")
> **Host:** ETHGlobal (pre-recorded session)
> **Length:** ~33 min, no Q&A
> **Focus:** A2A (communication), x402 (payments), ERC-8004 (identity and trust), HCS (feedback storage)

---

## ⚡ Act on these first

The talk mentions no deadlines, whitelists or access forms. These are the things you need before following along.

| What | Why you need it | How |
| --- | --- | --- |
| **Workshop repo** | Holds all the code shown | QR code on screen at ~3:16–3:34. The URL is not in the transcript |
| **Hedera's x402 implementation** | Express server, facilitator and Axios client examples | Spoken as "hederadev x402 hedera" (9:28). Exact repo path unconfirmed |
| **Hedera Discord** | Where the team offers help | https://hedera.com/discord (URL from the prize page) |

---

## TL;DR

- Agents that do business need three layers: **identity**, **communication** and **payment**.
- The stack shown: **ERC-8004** for identity, **A2A** for communication, **x402** for payment.
- **x402** wraps existing endpoints in payment middleware: about **15 lines** gated two endpoints.
- A **facilitator** verifies and settles payments, so your business server never executes blockchain transactions.
- The demo put an LLM behind an **A2A endpoint** and charged **a tenth of a cent in USDC** per request, settled on Hedera.
- **ERC-8004** adds three registries: **identity** (an NFT), **reputation** and **validation**.
- **HCS** can store feedback onchain, avoiding mutable web servers and IPFS pinning.

---

## 1. The Three Layers

_(0:58 – 3:00)_

| Layer | Question it answers | Technology |
| --- | --- | --- |
| **Identity** | Who is this agent, where is it, can I trust it? | ERC-8004 |
| **Communication** | How do I talk to it programmatically, as a human or an agent? | A2A, created by Google and now open source |
| **Payment** | How do I pay it when it charges a fee? | x402 |

---

## 2. A2A: Communication

_(3:46 – 6:30)_

Folder in the repo: spoken as "A2A agent", at the root.

Every A2A agent has an **agent card** describing:

- what the agent does and where it sits
- its skills and capabilities, including whether it streams
- its default input and output modes

Types and APIs come from the **A2A JS SDK**. There is also a Python one.

| Side | What you do |
| --- | --- |
| **Server** | Implement the agent, then host it, here on Express |
| **Client** | Create a client from the agent card, then send a message. For an AI agent, that message is effectively the prompt |

The first example only returns a fixed message.

---

## 3. x402: Payments

_(6:36 – 12:21)_

A web protocol for accepting crypto payments, such as stablecoins, on existing web servers. It suits **micropayments**.

**Real-world example:** Cloudflare, described as one of the main contributors and part of the x402 Foundation, talks about **pay per crawl**: pay per request instead of buying a subscription.

### Adding it to a server

1. Take your existing Express server (GET or POST endpoints).
2. Import the payment middleware from the x402 Express library.
3. List the endpoints to charge for, with prices.

Example: a "get Hedera USDC" endpoint priced at **a tenth of a cent**.

### Wrapping an A2A agent

1. Build the A2A server: agent card, agent executor, configuration.
2. Register it on the Express app at an A2A endpoint. The path is your choice.
3. Put the payment middleware **before** it, pricing the POST endpoint.

---

## 4. The Facilitator

_(12:21 – 13:56)_

The facilitator separates blockchain logic from business logic.

| Role | Responsibility |
| --- | --- |
| **Your server** | Specifies the **facilitator URL** and the **pay-to address** |
| **Facilitator** | **Verifies** the client's transaction, then **settles** it |

Many servers can share one facilitator. The demo runs its own locally.

---

## 5. The Paid Agent Demo

_(13:56 – 18:11)_

```
Client (Axios + payment interceptor, Hedera account as signer)
    │  JSON-RPC POST: "Tell me about a stock"
    ▼
Express server ── x402 middleware ──▶ Facilitator (verify, settle)
    │
    ▼
A2A agent executor ──▶ LLM picks a random NASDAQ stock and summarizes it
```

- A2A uses **JSON-RPC**, not a typical REST API, so the client posts a JSON-RPC body.
- The client wraps its requests with the x402 **payment interceptor** helper.
- Files: in the x402 folder, under TypeScript examples: Express server, facilitator and Axios client.
- Run order: facilitator, then server, then client, after setting environment variables.

**Result:** the agent answered (the pick was DocuSign), and HashScan showed a tenth of a cent in USDC sent to the pay-to account.

> The speaker's own caveat: _"it's technically not even an agent, it's just an LLM."_

---

## 6. Why Agents Need Trust

_(18:11 – 20:04)_

The demo was controlled: the speaker built both sides. Autonomous agents will discover and pay agents run by strangers, and must judge whether one **will provide value before paying it**.

The speaker's improvised example: your assistant agent buys research about a client from a **data broker agent**.

---

## 7. ERC-8004: The Three Registries

_(20:04 – 23:18)_

At its core, **a set of smart contracts**: a deliberately unopinionated framework of primitives for agents to identify, find, evaluate and interact with each other trustlessly.

| Registry | What it does |
| --- | --- |
| **Identity** | Gives the agent an ID as an **NFT**, with a schema that can point to its A2A agent card |
| **Reputation** | Maps feedback to the agent's identity, readable before dealing with it |
| **Validation** | Not always required. Checks whether reputation carries weight: _"reputation for the reputation"_ |

> Reputation is easy to falsify, which is why validation matters. The speaker said they had not looked into validation much.

---

## 8. Registering an Agent on Hedera

_(23:18 – 27:47)_

Folder: spoken as "ERC-8004 JS". A Hedera test script registers an agent, then gives it feedback.

1. **Set up** EVM addresses and the ERC-8004 client with the registry addresses. Hedera registries are already deployed, with addresses on the ERC-8004 contracts GitHub.
2. **Register:** calls the identity registry, which **mints an NFT**. The signer becomes the owner.
3. **Get the agent ID** from the response.
4. **Set metadata** using the standardized schema, hosted on a web server, IPFS or elsewhere.

| Metadata | Purpose |
| --- | --- |
| Name, description | Describe the agent |
| Endpoints | Point to the A2A agent card |
| Trust mechanisms | Reputation in this demo; validation also possible |
| **Registrations array** | Points **back** to the agent ID on the identity registry |

> The back-link matters: it shows the registered agent really belongs to you and was not registered by someone else.

---

## 9. Feedback

_(27:47 – 30:20)_

```
Client ── request + payment ──▶ Server agent
Client ◀── signed feedback authorization ── Server agent
Client ── score + authorization ──▶ Reputation registry
```

- The server agent authorizes a **specific client**, then signs the authorization.
- Only that client can use it to leave feedback.
- Feedback is a **score from 0 to 100**, plus an optional **feedback URI** for richer data.

---

## 10. Where Feedback Lives

_(30:20 – 31:52)_

| Storage | Trade-off |
| --- | --- |
| **Web server** | Can be changed, so store its hash onchain to detect tampering |
| **IPFS** | Content can't change, so no hash needed, but it must stay **pinned** or may be lost |
| **HCS** (Hedera Consensus Service) | Onchain and immutable; the speaker says it never gets lost |

Feedback can then be read and indexed for agent discovery.

---

## 11. What This Means for Queue

_Not from the talk. Compared with `documents/partners/bounties.md`._

| Workshop piece | Bounty relevance |
| --- | --- |
| x402 paid agent | One way to show earning for **Most Profitable Agent**, which must also **pay for an input** |
| Paying for data via x402 | Extra points for **Smartest DeFi Agent** |
| ERC-8004 identity | Extra points in both main Hedera tracks |
| HCS | Extra points: revenue and cost ledger (Most Profitable), decision audit trail (Smartest DeFi) |
| Agent identity plus ENS | ENS asks for names linked to an agent registry entry (ENSIP-25) |

> The workshop client and server were both the speaker's. For Most Profitable Agent, **payments from your own wallets do not count**.

---

## 12. Links & Support

| Resource | Where |
| --- | --- |
| Support | Hedera Discord: https://hedera.com/discord |
| Workshop repo | QR code in the video |
| ERC-8004 contracts and registry addresses | GitHub, URL not spoken |
| Hedera docs | https://docs.hedera.com/ (from the prize page) |
| Blocky402 facilitator | https://blocky402.com/ (from the prize page, not mentioned in the talk) |

**Getting started checklist** (ours, based on the talk):

- [ ] Get the workshop repo URL from the QR code
- [ ] Run facilitator, server and client, and find the payment on HashScan
- [ ] Register an agent with ERC-8004 and confirm the metadata back-link
- [ ] Run the authorize-then-submit feedback flow
- [ ] Check every package, address and API against current docs before building on it

---

## Transcription Notes

Cleaned from an auto-generated transcript. Corrections applied: _X42 / X4 / XOR2 / Explorer 2 / Explorator / exploratory 2_ → **x402**, _ERC 804 / ERC80004_ → **ERC-8004**, _828_ → **A2A**, _Hideera / Hadira / Hideeria_ → **Hedera**, _pmppm / PMPD_ → **pnpm**, _feedback off_ → **feedback auth**, _hash scan_ → **HashScan**, _paper cruel_ → **pay per crawl**, _chatbt_ → **ChatGPT**, _docuign_ → **DocuSign**, _ser_ → **signer**.

Items worth verifying against source material:

- **Price:** mostly "a tenth of a cent", but also "one cent of a percent" (12:06) and "onetenth of a set" (16:48). Recorded as a tenth of a cent.
- **Speaker, recording date and repo URL** are not in the transcript. Code may have changed since.
- **Feedback authorization** is described as shown in the talk. Check it against the current ERC-8004 spec.
- **Repo and folder names** are as spoken and may be spelled differently.
- **A2A ownership:** the speaker said "I think" it is now owned by the Linux Foundation.

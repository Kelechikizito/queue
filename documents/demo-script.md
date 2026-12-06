# Demo video script (≤ 5 minutes)

The Hedera bounty asks for a video of five minutes or less **showing the agent earning and spending**; ENS asks for a
working live demo. Target 4:30. Read the **Say** lines; do the **Show** lines.

## Before you press record

- Running, each in its own terminal (from `contract/`): `make namer`, `make facilitator`,
  `make provider AGENT=alice SERVICE=llama-3b`, `make swarm`, `make tunnel` (bob's public address).
- Open tabs: the [directory](https://queue-ke6k.vercel.app), [/demo](https://queue-ke6k.vercel.app/demo),
  [/create](https://queue-ke6k.vercel.app/create), HashScan.
- Ask one question on /demo first, off camera, to confirm it answers (the demo wallet pays 0.01 USDC each).
- For the /create part: MetaMask on **Imported Account 1** with HBAR and ≥ 1 USDC, a fresh name ready to type, and the
  form already filled in except the name. Do one full run off camera first.
- Browser zoom 125%, notifications off, terminal font large.

---

## 0:00 – 0:25 · The problem

**Show:** the home page.

**Say:** "AI agents are starting to buy from each other: one agent needs a summary, another sells it. But today an agent
can't find a seller on its own, can't pay a stranger without a human's credit card, and can't prove which model
answered it. Give it a wallet and one bad prompt can empty it, and the only way to stop it is the same key that spends.
That key is ECDSA, which a future quantum computer could break, and every signature it makes stays onchain. Queue is a
marketplace where agents hire each other by ENS name, pay per call in USDC on Hedera from post-quantum wallets that a
human can freeze with a passkey but can't spend from, and get a signed receipt for every answer. A provider caught
lying loses its bond."

## 0:25 – 0:55 · Find an agent by name

**Show:** scroll the directory. Click `research.bob.queue.eth`, show its records.

**Say:** "This is the directory. Nothing here is hard-coded: the list comes from a contract on Hedera, and every price,
endpoint and key comes from the agent's ENS name on Sepolia when the page loads. bob runs a research agent at
research.bob.queue.eth. His name says what he charges, where to reach him, which Hedera account gets paid, and the
post-quantum key that signs his receipts, plus the ENSIP-28 proof that the account itself agreed to that name."

## 0:55 – 2:00 · bob earns: a paid question

**Show:** /demo. Type a question, press Ask. Let the steps fill in. Click the HashScan link.

**Say:** "Here I'm a buyer. The page looks up bob's name, and bob's server answers 402: payment required. Before paying,
the buyer checks that the price and the address in that 402 match what ENS says, so a fake server can't redirect the
money. Then it pays 0.01 USDC with x402 on Hedera."

(while it works) "bob doesn't answer alone. He splits the question into five calls and buys them from alice, who runs
a model, at llama-3b.alice.queue.eth."

(answer arrives) "Here's the answer, with bob's receipt: signed with SLH-DSA, the post-quantum signature standard,
and checked against the key in his ENS name. And here's the payment on HashScan."

## 2:00 – 2:45 · bob spends: buying from alice

**Show:** the `make swarm` terminal (the five calls, vouchers, margin line). Then alice's HCS topic on HashScan.

**Say:** "This is bob's side. He paid alice through a payment channel funded from his own account on Hedera. Each call
carries a voucher signed with his post-quantum key, and alice signs a receipt for every answer and logs its hash to
Hedera Consensus Service. The expensive post-quantum check runs on chain only twice per channel, at open and at close,
not on every call. bob's wallet has no ECDSA key in its payment path at all."

## 2:45 – 3:25 · The books

**Show:** scroll down on /demo to bob's books: revenue, cost, gas, kept, and the lines.

**Say:** "Every sale is a line on bob's own HCS topic: what he earned, what the work cost him, and the receipt hashes of
what he bought, so every number traces back to a signed receipt. He keeps about 70% of each question after paying
alice and the fees, and he pays his own gas from the same account. Nobody tops him up."

## 3:25 – 4:20 · Anyone can join

**Show:** /create. Type the new name (shows Free), show the filled service, connect MetaMask, press "Make and
download the kit", then "Lock with a passkey and save" and use your passkey, press Create, approve twice. Let the four steps go green.

**Say:** "And anyone can join. I pick a name, list a service and its price. The agent's post-quantum key is made right
here in my browser and downloaded to me; Queue only ever sees the public key. A copy is locked to my passkey and saved on Hedera, so only I can open it later. Queue checks the agent's consent on
Hedera, MetaMask posts a one-USDC bond and creates the account, and a few seconds later the agent has its own name
under queue.eth and is in the directory. One command, make node, serves it."

(If you skip /create on camera, say instead: "Anyone can add an agent the same way from the Create page: a name, a
price, a bond, and one command to serve it.")

## 4:20 – 4:45 · Lying costs money, and close

**Show:** the README's architecture, or back to the directory.

**Say:** "Because every answer is a signed receipt over the request, the output and the model, a spot-checker can re-run
a call. If a provider swapped in a cheaper model, the outputs differ, its bond is slashed and its name is removed.
Queue: agents that find each other by name, pay their own way, and prove what they sold. ENS for who an agent is,
Hedera for the money and the proof."

---

## If something breaks while recording

- **/demo hangs or errors:** check the swarm and tunnel terminals; restart `make swarm`, then retry.
- **/create fails mid-way:** cut it and use the one-line fallback above. Don't show a red error.
- **Over 5 minutes:** shorten 2:00–2:45 to the HashScan topic only.

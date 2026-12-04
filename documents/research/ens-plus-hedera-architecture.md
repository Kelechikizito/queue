# Building on ENS (Sepolia) and Hedera together

Written 2026-12-04. Related: `ens-lessons-from-herit.md`, `../partners/ens.md`, `../partners/bounties.md`.

## The question

ENSv2 is on Sepolia, but Hedera is its own chain. How can one project use both partners?

## The answer: different jobs, no bridge

- **Sepolia (ENS) holds identity.** It answers "who is this agent, where do I reach it, how do I pay it?"
- **Hedera does the work.** Payments (x402), HTS tokens, the ERC-8004 registry, the HCS audit trail and scheduled actions all happen there.
- **ENS records point at Hedera.** Resolution always starts on L1, but a record can hold an address or ID on any chain. From `partners/ens.md`: *"Resolve from L1 even when the target chain is an L2 or non-EVM. Pass a coinType."*

Nothing crosses chains onchain. The app, and other agents, read Sepolia, then act on Hedera.

```
         Sepolia (ENSv2)                          Hedera (testnet 296)
   ┌──────────────────────────┐            ┌───────────────────────────────┐
   │ scout.queue.eth          │            │ agent's Hedera account        │
   │  addr(coinType 296) ─────┼──────────► │  receives x402 payments (HBAR) │
   │  agent-registration ─────┼──────────► │ ERC-8004 registry entry       │
   │  agent-endpoint[mcp]     │            │                               │
   │  payment-preference ─────┼──────────► │ "pay me HBAR/USDC on Hedera"  │
   │  text: hcs-topic ────────┼──────────► │ HCS topic = audit trail       │
   └──────────────────────────┘            └───────────────────────────────┘
               ▲                                         ▲
               └────── your app / other agents ──────────┘
            1. resolve the name on Sepolia   2. act and pay on Hedera
```

## What happens at runtime

1. Agent A wants a service and looks up `scout.queue.eth` through the Universal Resolver on Sepolia.
2. The records give A the MCP endpoint, the Hedera address, the accepted assets and the ERC-8004 entry.
3. A checks that entry on Hedera, then pays over x402 on Hedera.
4. Scout does the work and logs it to HCS. A text record on the ENS name points to that HCS topic, so anyone can audit it starting from the name.

## The records that tie the chains together

| Record | What it holds |
|---|---|
| `addr` with an ENSIP-11 coinType | Hedera EVM address. The coinType is `0x80000000 \| chainId`: **2147483944** for testnet (296) and **2147483943** for mainnet (295). |
| ENSIP-25 `agent-registration[<ERC-7930 registry>][<agentId>]` | Points to the ERC-8004 registry on Hedera. ERC-7930 addresses include the chain ID, so the registry can live on Hedera. |
| ENSIP-26 `agent-context`, `agent-endpoint[mcp\|a2a\|web]` | What the agent does and how to reach it. |
| ENSIP-31 `payment-preference` | Says "pay me on Hedera, in HBAR or USDC." Pairs with x402. |
| ENSIP-28 linked accounts | The agent's Hedera account, with that account's signed consent. |
| Custom text record (e.g. `queue.hcs-topic`) | HCS topic ID, for the audit trail. |

## An option for extra novelty: CCIP Read from Hedera

Keep `queue.eth` on Sepolia, but serve the agents' subnames through CCIP Read. With CCIP Read, the ENS client fetches a name's records from an offchain gateway instead of reading them from the chain. The gateway would read live state from Hedera's mirror node, such as balance, reputation or the latest HCS message. Records would then always match what's on Hedera.

**Risk:** the ENS bounty requires names to be "registered … and resolve." Subnames served through CCIP Read may not count as registered.

**Safer mix:** register the agents' subnames onchain, and use CCIP Read only for fast-changing records like status or reputation.

## Practical details

- **Two RPC endpoints and two kinds of gas.** Sepolia ETH pays for ENS writes; HBAR pays on Hedera. Each agent needs a key on both chains, or a Hedera key plus a delegated record-editing role (EAC) on ENS.
- **Write to ENS rarely.** Write at setup, and when an agent is created, removed or changes its records. Keep frequent activity on Hedera, where fees are low and finality is about 3s.
- **Cache resolution.** Sepolia is slower than Hedera. Resolve a name once per session or job, not on every call.
- **Both bounties are satisfied.**
  - ENS: names are registered and resolve on Sepolia (mainnet earns bonus points).
  - Hedera: agents earn, spend and perform DeFi actions on Hedera. Payments from your own wallets don't count.

## To verify before building

- [ ] How ENS encodes a native Hedera account ID (`0.0.x`), whether as SLIP-44 coinType 3030 or otherwise. Using the EVM-alias address avoids the question.
- [ ] The ERC-7930 format for a Hedera registry address.
- [ ] That ENSIP-25, 26 and 31 record keys are unchanged; all three are still drafts.
- [ ] That viem resolves an `addr` record with coinType 2147483944 end to end.
- [ ] Whether the ENS bounty accepts subnames served through CCIP Read, if we use it. Ask in the ENS Discord.

# ENS: what worked in Herit, and what Queue should add

Written 2026-12-04. Sources: `../herit/README.md`, `../herit/ARCHITECTURE.md`, `documents/partners/ens.md`, `documents/partners/bounties.md` (ENS: *Best Integration of AI Agents with ENSv2*, $5,000).

---

## 1. What stood out (yours)

1. **Clear relationship between each name and its subnames.** `herit.eth` → `alice.herit.eth` → `son.alice.herit.eth`. Each level means something: protocol → estate → heir.
2. **Feasible utility.** The name did a job, not just a label.
3. **Novel use of names, subnames and sub-subnames.** A three-level hierarchy, each level with its own registry.

## 2. Other things Herit did well

| # | Observation | Where in Herit | Why it mattered |
|---|---|---|---|
| 1 | **ENS was the source of truth for authorization.** `canClaim` asks the ENS registry whether the heir holds the role, not Herit storage. | `AccessControlGate.canClaim` | Removing ENS would break the app. That is how judges tell a real integration from a cosmetic one. |
| 2 | **Custom roles in ENSv2's own role bitmap.** `ROLE_HEIR_CLAIM` sits at nybble 10, beside ENS's roles instead of a separate system. | `HeritRolesLib.sol` | Used Enhanced Access Control as designed, which few teams will do. |
| 3 | **Changes in state became role grants.** The subname existed from day one with the claim bit withheld; unlock granted it. | `registerHeir` / `unlockHeir` | The name's permissions told you the estate's status. A change in permission was the product event. |
| 4 | **Text records as public, readable metadata.** `herit.relationship`, `herit.share`. | Heir registration | Anyone can verify the will without trusting Herit's UI. |
| 5 | **One registry per entity.** Each estate got its own `UserRegistry` through `VerifiableFactory`. | `openEstate` | Isolation: one estate cannot touch another's names. |
| 6 | **Handled the name's lifecycle.** The estate name is renewed before roles are granted, so no role lands on a lapsed name. | `HeritRegistry._unlock` | Expiry is a real failure mode most teams ignore. |
| 7 | **The name was bound to something strong.** Heir subname + World ID: a unique, live human. | `LivenessAttestor` | A name is only as trustworthy as what proves who controls it. |
| 8 | **The name tells the story.** `daughter.alice.herit.eth` explains the product before anyone reads a line. | README, demo | Judges understand it in five seconds. |
| 9 | **Honest about limits.** README states names are invisible in the ENS app (frozen hackathon set). | Known issues | Credibility, and judges don't discover it themselves. |

## 3. What Herit did not do, and Queue should

The ENS bounty for this event is about **agents**, and it names standards Herit never touched. Each is a chance to score.

| Gap in Herit | What to do in Queue | Bounty line it answers |
|---|---|---|
| No agent-registry link | Set the **ENSIP-25** `agent-registration[<ERC-7930 registry>][<agentId>]` text record, pointing to the agent's **ERC-8004** entry. ERC-8004 is also extra points in Hedera's tracks, so one action serves two bounties. | "link its name to its entry in an onchain agent registry" |
| No discovery records | **ENSIP-26** `agent-context` and `agent-endpoint[mcp]` / `agent-endpoint[a2a]` / `agent-endpoint[web]`. Another agent should find and call yours from the name alone. | "Publish what an agent does and how to reach it over MCP or A2A" |
| No payment records | **ENSIP-31** `payment-preference`: accepted assets and preferred chains (e.g. HBAR or USDC on Hedera). Pairs with x402. | "declare which assets and chains it prefers to be paid in" |
| No linked accounts | **ENSIP-28** name-owned accounts, each with the account's signed consent (e.g. the agent's Hedera account). | "list the accounts it operates with each account's signed consent" |
| Roles granted only by the protocol | **Delegate record-editing rights to the agent itself** with EAC: the agent may update its own `agent-context` or price, but not its endpoint or payment address. Revoke when it misbehaves. | "delegate the rights to edit specific records of your name to an agent" |
| Fixed set of names | **Fleet lifecycle**: spawn a subname per new agent, prune ones that lose money or fail, regrow. The subtree *is* the fleet. | "spawn new agents under it, or let an evolutionary loop prune the weak ones" |
| Herit read the registry directly | **Resolve through the Universal Resolver** (viem ≥ 2.35). Other agents and wallets resolve names the normal way, so discovery works outside your own app. | "a name others can find, verify, and pay" |
| Names invisible in the ENS app | Register on the **regular Sepolia ENSv2 set**, or mainnet, so names show in the ENS app and any resolver. Check what the bounty's "must resolve" means before choosing the frozen hackathon set again. | "registered on Sepolia or Mainnet and resolve, with bonus points for Mainnet" |
| No reverse names | Set a **primary name** for each agent's address, so explorers and counterparties show `trader.queue.eth`, not `0x…`. | Identity |

## 4. Patterns to reuse

- **The test for "not cosmetic":** if you deleted ENS, would the agents still find, trust and pay each other? If yes, ENS is decoration. Make discovery, authorization or payment routing go through the name.
- **Each level of the hierarchy means one thing.** Decide what a parent, child and grandchild are before writing code (e.g. protocol → operator or fleet → agent → task or job).
- **State lives in roles and records, readable by anyone.** Status, reputation and price as text records; permissions as roles. The UI just reads ENS.
- **Bind each name to proof.** Herit used World ID. For agents: ERC-8004 entry (ENSIP-25), signed account consent (ENSIP-28), and an audit trail such as an HCS topic id in a text record.
- **No hardcoded values in the demo.** The bounty requires it. Resolve everything live, including the agent's endpoint and payment address.

## 5. Illustrative hierarchy (not decided)

How the patterns could look once Queue's concept is settled:

```
queue.eth                         protocol: rules, registry links
└── alice.queue.eth               operator: owns a fleet, holds funds
    ├── scout.alice.queue.eth     agent: ENSIP-25/26/31 records, own Hedera account (ENSIP-28)
    │   └── job-42.scout.alice.queue.eth   one task or job: status, result hash, expiry
    └── trader.alice.queue.eth    agent: may edit its own price record (EAC), not its payout address
```

## 6. Pitfalls Herit hit (from `partners/ens.md` and the Herit README)

- Owning a subname does not grant roles on the parent's resolver (`EACUnauthorizedAccountRoles`). Plan who holds which resolver role.
- Permissioned Resolver setters take **DNS-encoded names**, not namehashes.
- Look up the resolver fresh each time; key caches by labelhash, since token IDs change.
- Don't use the Name Wrapper in new projects.
- viem returns `null` when a CCIP Read gateway fails. Use `strict: true` while debugging.
- Check mainnet's ENSv2 status before any mainnet write; the docs disagree.
- Run the acceptance test: `ur.integration-tests.eth` must resolve to `0x2222…2222`.

---

**Before building:** recheck every ENSIP above against docs.ens.domains. ENSIP-25, 26 and 31 are marked draft, and the record key formats may change.

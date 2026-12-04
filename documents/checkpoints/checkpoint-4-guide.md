# Checkpoint 4 — Quick checks

Goes with [build-plan.md](../build-plan.md) Checkpoint 4. Done by Claude.

**Goal.** Close the last open items in ARCHITECTURE §12, with sources, before writing contracts that depend on them.

---

## 1. Is ERC-8004 on Hedera testnet? **Yes. Use it; don't deploy our own.**

ERC-8004 is the standard on-chain registry of AI agents: each agent is an NFT with a URI and some data. The official
deployment uses the same addresses on every testnet. Hedera testnet isn't in their README, so we checked the chain:

| Contract | Address on Hedera testnet | What we found |
|---|---|---|
| `IdentityRegistry` | `0x8004A818BFB912233c491871b3d84c89A494BD9e` | a proxy; `name()` = `AgentIdentity`, `getVersion()` = `2.0.0` |
| `ReputationRegistry` | `0x8004B663056A597Dffe9eCcC1965A193B7388713` | a proxy; points at the identity registry above |

Same owner (`0x5472…2603`) and same implementation (`0x7274…9c02`) as the Sepolia deployment, so it is the official
one, not a copy. People use it: several `register()` calls on 2026-12-04.

**What this changes for checkpoint 7.** `register()` makes **whoever calls it** both the owner of the agent NFT and its
`agentWallet`. Moving the NFT afterwards **clears** `agentWallet`. So the factory must not register and then hand the
NFT over. Instead **each `AgentAccount` registers itself, from its own constructor**. During a constructor the contract
has no code yet, so the NFT mint doesn't ask it to accept the token (`onERC721Received`). We'll confirm this in a
test at checkpoint 7.

## 2. Does viem look up a Hedera address from ENS? **The path works; the final proof comes at checkpoint 10.**

ENS stores one address per chain, keyed by a **coin type**. For an EVM chain it's `0x80000000 | chainId`, so Hedera
testnet (296) is `2147483944` (`toCoinType(296)` in viem).

- viem 2.58.10's built-in Sepolia lookup contract (`0xeeee…eeee`) **is** ENSv2's Universal Resolver proxy. No custom
  setup needed.
- New helper: `agents/src/ens/hederaAddress.ts` → `resolveHederaAddress(client, name)`. It's the one the agents and
  the Namer will use.
- `node src/ens/checkResolve.ts queue.eth` → resolver `0x0…0`, Hedera address `null`. That's correct: `queue.eth`
  has no resolver yet.

A real "name → Hedera address" answer needs our resolver and records (checkpoints 9–10). It's now part of checkpoint
10's stop: `node src/ens/checkResolve.ts alice.queue.eth` must print the `AgentAccount`.

## 3. Are the ENSIP record keys unchanged? **Yes, but three of our records were described wrongly.**

Checked against `ensdomains/ensips` at commit `7f1a35f` (2026-12-03). All four are still drafts. What each needs:

| ENSIP | Record | Kind | Exact key and value |
|---|---|---|---|
| 25 | link to the ERC-8004 entry | text | `agent-registration[<registry>][<agentId>]` = `"1"`. `<registry>` is the ERC-7930 address of the Hedera registry: `0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e` |
| 26 | what the agent does, where to reach it | text | `agent-context`, `agent-endpoint[mcp]`, `agent-endpoint[a2a]`, `agent-endpoint[web]` (unchanged) |
| 28 | accounts the name owns | **data** | `accounts[296]` = `abi.encode(account)`; `accounts[296][0x<account>]` = `abi.encode(expiresAt, signature)` |
| 31 | how it wants to be paid | **data** | `payment-preference` = USDC on Hedera testnet `0x00010000020128140000000000000000000000000000000000068cda` then HBAR `0x0001000002012800` |

**ERC-7930** is a compact way to write "this address on this chain": version `0001`, chain type `0000` (EVM), chain id
length and bytes (`02 0128` = 296), address length and bytes (`14` + 20 bytes).

**Data records** (ENSIP-24) hold raw bytes and are set with `setData`, not `setText`. Our resolver role
`ROLE_SET_DATA` (bit 24) covers them.

**ENSIP-28 and our quantum-safe wallet.** The proof is an EIP-712 "consent" signature, and for a contract account the
check is ERC-1271 `isValidSignature`. Our wallet signs with SLH-DSA, which is too heavy to check inside one call on
Hedera. So: the consent digest is verified first, in steps, by `SlhDsaStepVerifier`. Then
`AgentAccount.isValidSignature(digest, …)` simply returns "yes" if `isVerified` holds for that digest. One more thing
for checkpoint 5.

## 4. Verified at the stop

- [x] ERC-8004: found, confirmed official, and the registration rule is written into checkpoint 7.
- [x] viem: Sepolia lookup goes through ENSv2; helper written; the final proof moved to checkpoint 10.
- [x] ENSIPs: keys checked; ARCHITECTURE §6.4 now has exact keys and values; §12 ticked (viem item `[~]` until
      checkpoint 10).

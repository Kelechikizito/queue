# Checkpoint 8 — `QueueDirectory` (an ERC-721T agent registry)

Goes with [build-plan.md](../build-plan.md) Checkpoint 8.

**Goal.** Hedera knows which services are live, because Hedera contracts can't read Sepolia. And the list is a
standard agent registry (ERC-8048's agent profile, "ERC-721T"), so agent tools can read it next to ERC-8004.

---

## 1. The picture

```
Sepolia (ENS)                               Hedera
─────────────                               ──────
llama-70b.alice.queue.eth   ── Namer ──►   QueueDirectory.list("llama-70b.alice.queue.eth", aliceAccount, context, x402)
  agent-registration[<directory>][1] = "1"      ├─ serviceNode = namehash(name)   (computed on-chain)
                                                ├─ token #1 minted to aliceAccount (can never move)
                                                └─ metadata: address[0x0001000002012800] = aliceAccount
                                                             endpoint[ens]  = "llama-70b.alice.queue.eth"
                                                             context        = "Llama 3.3 70B, …"
                                                             endpoint[x402] = "https://…"
ChannelEscrow (checkpoint 11) ──► isListed(serviceNode)? serviceOf(serviceNode) → (tokenId, payee)
```

## 2. ERC-8048 in one minute

- **Core:** `metadata(tokenId, key) → bytes` and `event MetadataSet(tokenId, indexedKey, key, value)`, emitted on
  **every** change. ERC-165 id `0xdf670be1`.
- **Agent profile (ERC-721T):** reserved keys `context`, `endpoint[<type>]` (`mcp`, `a2a`, `web`, `x402`, `ens`),
  `address[<ERC-7930 chain id>]`, `account[<chain id>][<i>]`. They must live on-chain, not in `tokenURI` JSON.
- **Metadata authority extension:** one account writes every token's metadata. `tokenMetadataAuthority()` and
  `event TokenMetadataAuthoritySet(authority)`, emitted at deploy and on every change. ERC-165 id `0x04f90b41`.

Hedera testnet's ERC-7930 chain id is `0x0001000002012800`: version `0001`, EVM `0000`, length `02`, `0128` = 296,
address length `00`.

## 3. Decisions

| Decision | Why |
|---|---|
| **The directory computes the service id** from the ENS name (`NameCoder.namehash(NameCoder.encode(name), 0)`) | The token's `endpoint[ens]` can never disagree with the node buyers pay against. Fuzzed against an independent namehash; matches `cast namehash`. |
| **Tokens can't be transferred** (`_update` allows only mint and burn) | The holder is the payee. If the token could move, `ownerOf` and the real payee would drift apart. Even the account's own signed `execute` can't move it (integration test). |
| **`address[<hedera>]` is reserved** | Set only at listing, to the holder. `setMetadata` refuses it, so even the Namer can't redirect it. |
| **Delisting burns; records stay** | `isListed` turns false and `ownerOf` reverts. The records don't change, so no events are needed, and they stay readable as history. Relisting gets a new token id. |
| **Token ids start at 1** | 0 means "not listed" in `serviceOf`. The id is the `<agentId>` in the service's ENSIP-25 record. |
| **Namer = metadata authority; owner can replace it** (`Ownable2Step`) | The Namer is a server with an ordinary key. If that key leaks or is rotated, the owner moves the authority without redeploying. |
| **`_mint`, not `_safeMint`** | The holder is an `AgentAccount` with no `onERC721Received`; nothing to call back. |

## 4. Files

- `contract/src/QueueDirectory.sol`
- `contract/src/interfaces/IERC8048.sol`: `IERC8048Metadata`, `IERC8048TokenMetadataAuthority`

## 5. Tests (120 pass in total, + 1 fork test with `FORK=true`)

| Suite | Count | Proves |
|---|---|---|
| `unit/QueueDirectoryTest` | 27 | listing mints to the payee and writes the profile; events; namehash = `cast namehash`; only the Namer writes; zero account, empty or malformed name, double listing refused; update; reserved key; delist burns, history stays, relist gets a new id; no transfers, even approved; authority read, announced at deploy, replaced by the owner only; ERC-165 ids |
| `fuzz/QueueDirectoryFuzzTest` | 4 × 1,000 | any label's id is its namehash; strangers can't list, set or delist; the Namer can set any key but the reserved one; tokens never move |
| `fuzz/QueueDirectoryInvariantTest` | 3 invariants, 12,800 calls, 0 reverts | listing always matches what the Namer did; the Hedera address always equals the holder; tokens held = services listed |
| `integration/OperatorListingTest` | 2 | factory → `OperatorCreated` → Namer lists → the account holds both its ERC-8004 entry and its listing; a signed `execute` can't move the listing |

Coverage: 98.2% lines, 100% branches and functions. The one line is the `onlyNamer` modifier, which coverage
can't attribute (it runs on every Namer call).

## 6. Verified at the stop

- [x] Only the Namer can write; delisting burns the token and `isListed` turns false.
- [x] `supportsInterface(0xdf670be1)` and `(0x04f90b41)` are true.
- [x] Unit, fuzz, invariant and integration tests pass.
- Deploy: with the factory at checkpoint 10, when the Namer's key exists.

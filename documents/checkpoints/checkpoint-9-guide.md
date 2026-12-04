# Checkpoint 9 — `QueueRegistrar` on Sepolia

Goes with [build-plan.md](../build-plan.md) Checkpoint 9.

**Goal.** `queue.eth` hands out operator names, and only through Queue. Each party can write only the records that
are theirs (ENSv2 Enhanced Access Control).

---

## 1. First: `queue.eth` moved to the set that resolves

Sepolia has two ENSv2 deployments. `queue.eth` was first registered on the older one (`.eth` registry `0x67b7…`).
The Universal Resolver at `0xeEeE…EeEe`, which viem, wallets and the ENS app use, reads the newer one:

```
Universal Resolver 0xeEeE…EeEe → impl 0x6d80… → root 0xb458… → .eth 0xd4eb…   ← queue.eth now lives here
                                                  root 0x11b5… → .eth 0x67b7…   ← first registration (retired)
```

Check: `ur.integration-tests.eth` resolves to `0x2222…2222` through viem; it lives in `0xd4eb…`. So `queue.eth` was
registered again there (tx `0xb1bae5ac…94b5`, `script/register-queue-eth.sh`). Details in `documents/deployments.md`.

## 2. The tree

```
.eth registry (ENS)
  └─ queue                       you own it; subregistry → I_QUEUE_REGISTRY
       └─ I_QUEUE_REGISTRY       made by QueueRegistrar; only it can register here
            └─ alice             owner: alice's wallet (no roles); subregistry + resolver: alice's own
                 ├─ alice's UserRegistry          └─ llama-70b, qwen-coder … (services)
                 └─ alice's PermissionedResolver  holds alice.queue.eth AND every service's records
```

## 3. Who may write what (on each operator's resolver)

| Account | May set | Can't |
|---|---|---|
| operator's wallet | profile, endpoints, `agent-context`, Queue's own keys, `addr` (ETH, Hedera), `payment-preference`, `accounts[296]` | `queue.reputation` |
| agent's **record key** | `queue.price`, `agent-context`, `agent-endpoint[x402]` | addresses, payment preference, PQ key, reputation |
| Namer | `queue.reputation` | prices, endpoints, addresses |
| `QueueRegistrar` | root: first records (ENSIP-25 links), wipes pruned services | — |

## 4. Decisions

| Decision | Why |
|---|---|
| **One resolver per operator** | A per-key role covers every name in a resolver. Shared, alice's key could reprice bob. |
| **Operator gets named keys, not root** (changed from ARCHITECTURE's first draft) | A root text role includes `queue.reputation`. An operator who can write its own reputation makes it worthless. |
| **Name owned by the wallet with no roles on it** | Otherwise the operator could repoint its name at its own resolver and drop every rule above. |
| **Only the Namer calls `registerOperator` / `registerService` / `pruneService`** | It mirrors Hedera's `OperatorCreated`, so every name stands for a real operator (PQ wallet, ERC-8004, bond). The owner can replace the Namer (`Ownable2Step`). |
| **First records go through the registrar, setters only** | `records` may hold only `setText`/`setData`/`setAddress`. A `grantSetterRoles` or link smuggled in would bypass §3. |
| **Prune = unregister + `linkToRecord(name, 0)`** | Found by test: after unregistering, ENS falls back to the parent's resolver, which is the same resolver and still answers with the old records. Linking to record 0 (the empty default) silences it; registering again starts a fresh record. |
| **Every subname expires with `queue.eth`** | Herit lesson: no name outlives its parent. Registration stops once `queue.eth` lapses. |
| **Duplicate operator checked before deploying** | Like `AgentFactory`: a CREATE2 collision would burn all the gas sent. |

## 5. Tests (all on a Sepolia fork, real ENS contracts; skipped without `SEPOLIA_RPC_URL`)

| Suite | Count | Proves |
|---|---|---|
| `unit/QueueRegistrarForkTest` | 23 | names owned by the wallet, own registry/resolver, expiry = `queue.eth`'s; first records resolve through the **Universal Resolver**; only the Namer registers; duplicates, zeros, smuggled role grants, unknown operators, lapsed parent refused; **record key reprices but can't touch `addr`, `payment-preference`, PQ key or reputation**; **alice can't change bob's prices**; only the Namer writes reputation; the wallet can't repoint its name or grant roles; prune silences the name; relist starts clean; Namer handover |
| `fuzz/QueueRegistrarFuzzTest` | 3 (64/64/32 runs) | the record key can write no other text key; strangers can write nothing; any label registers and resolves on its own resolver |
| `fuzz/QueueRegistrarInvariantTest` | 2 invariants, 320 calls, 0 reverts | what resolves is exactly what each operator's own key set, `""` once pruned; cross-operator writes never land; live services are owned by their operator |
| `integration/OperatorNamingTest` | 1 | the whole story read from the name alone: ENSIP-25 link, context, price, reputation, Hedera payee; then pruned and silent |

Coverage: 98% lines, 100% functions; the one line is the `onlyNamer` modifier quirk. Run the fork suites with
`set -a; source ../.env; set +a; forge test`.

Two test traps worth knowing:
- `vm.prank` is used up by any call inside the arguments (e.g. `registrar.I_QUEUE_REGISTRY()`). Read it first.
- `makeAddr("alice")` has code on Sepolia, which refuses the ERC-1155 name token. Fork tests use `queue-…` labels.

## 6. Deploy (checkpoint 10, with the Namer's key)

Dry run done against live Sepolia (~2.9M gas). When the Namer's address exists:

```bash
cd contract
set -a; source ../.env; set +a
NAMER=0x<namer address> forge script script/deployment/DeployQueueRegistrar.s.sol \
  --rpc-url $SEPOLIA_RPC_URL --account sepolia-acc \
  --sender 0xDBC29E79b2B3b62C015AB598D0bb86681313d90F --broadcast
```

It deploys `QueueRegistrar` (you are its owner) and points `queue.eth`'s subregistry at its registry.
Gas per operator: ~2M (two proxies, ~20 role grants). Per service: ~0.2M.

## 7. Verified at the stop

- [x] Alice can't change bob's prices (unit, fuzz, invariant).
- [x] Alice's agent key can change her price but not her `addr` or `payment-preference`.
- [x] Everything read back through the Universal Resolver, as viem does.
- Deploy: checkpoint 10.

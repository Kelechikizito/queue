# Checkpoint 10 — The Namer

Goes with [build-plan.md](../build-plan.md) Checkpoint 10.

**Goal.** Names appear by themselves when an operator signs up. alice signs up once on Hedera; a few seconds later
`alice.queue.eth` and `llama-70b.alice.queue.eth` resolve on Sepolia, with her Hedera wallet and her price.

---

## 1. What happens, start to finish

```
Hedera                                              Sepolia
──────                                              ───────
make create-agent
  AgentFactory.create(pk, agentURI, bond)
    ├─ AgentAccount (PQ wallet, USDC linked)
    ├─ ERC-8004 #285, agentURI = registration file
    ├─ BondManager takes 1 USDC
    └─ emits OperatorCreated ──────────► Namer (agents/src/namer/namer.ts)
                                           1. reads the registration file from the event
                                           2. QueueRegistrar.registerOperator ──► alice.queue.eth
                                              (own registry + resolver, first records)
         QueueDirectory.list ◄──────────── 3. lists each service (mints a 721T token)
                                           4. QueueRegistrar.registerService ──► llama-70b.alice.queue.eth
                                              (links back to its directory token)
```

The Namer only names what the factory created. So every `*.queue.eth` name stands for a real operator: a PQ wallet,
an ERC-8004 entry and a bond.

## 2. The registration file is the input

alice's ERC-8004 registration file is `agents/registrations/alice.json`. `make create-agent` passes it as a
`data:application/json;base64,…` URI, so it is stored on-chain in the ERC-8004 registry. Nothing is hosted, and the Namer
reads it straight from the `OperatorCreated` event.

The standard fields (`type`, `name`, `description`, `services`, `active`) are ERC-8004's. Queue adds one block:

| `queue.` field | Used for |
|---|---|
| `label` | the name: `alice` → `alice.queue.eth` |
| `ensOwner` | who owns the name on Sepolia (alice's Sepolia wallet, no roles on it; checkpoint 9 §4) |
| `recordKey` | alice's agent's Sepolia key: may change only `queue.price`, `agent-context`, `agent-endpoint[x402]` |
| `services[]` | each becomes `<label>.alice.queue.eth`: `context`, `x402`, `model`, `price` |

The Namer refuses a file that isn't a `data:` URI, has a bad label, or lists the same service twice. The address
checksums must also be right.

## 3. Records the Namer writes

**`alice.queue.eth`:** `alias`, `description`, `addr` for Hedera (coin type `2147483944`) = her `AgentAccount`,
`queue.pq-scheme`, `queue.pq-pubkey`, and the ENSIP-25 link to her ERC-8004 entry:
`agent-registration[0x0001000002012814 8004a818…bd9e][285]` = `1`.

**`llama-70b.alice.queue.eth`:** `agent-context`, `agent-endpoint[x402]`, `queue.model`, `queue.price`, `addr` for
Hedera, and the ENSIP-25 link to its `QueueDirectory` token: `agent-registration[0x0001000002012814 15e7eaea…0723][1]`.

## 4. Decisions

| Decision | Why |
|---|---|
| **Safe to rerun** | Before each step the Namer reads the chain: is the operator named, is the service listed, is the subname taken? A crash halfway through resumes where it stopped, and nothing is done twice. |
| **Cursor in `agents/.keys/namer-state.json`** | It remembers the next Hedera block to read. Hashio serves logs in ranges of about 1,000 blocks, so it reads in 1,000-block chunks. |
| **Gas from the node, not from Foundry** | Sepolia charges ~5× Foundry for new state. The Namer asks the node for an estimate, adds 50%, and caps it at 16M (the per-transaction limit is 16.77M). |
| **One bad event doesn't stop the others** | Each event's error is logged and the loop moves on. |
| **x402 endpoint is `localhost` for now** | The provider server comes at checkpoint 12. alice's record key can change it then, without the Namer. |

Not done yet: `payment-preference` and the ENSIP-28 `accounts` record, and updating a service after its registration
file changes. They wait until the checkpoints that need them.

## 5. Run it

From `contract/`. Commands that send ask for your keystore password.

```bash
make associate-usdc      # once: let the deployer hold USDC (then ask Circle's faucet for USDC to 0.0.11718963)
make usdc-balance        # 20000000 = 20 USDC
make approve-bond        # BondManager may take 1 USDC
make create-agent        # alice's wallet + ERC-8004 + bond, one transaction (~2.07M gas)
make namer-once          # the Namer: name, list, name; then stop
make namer               # or keep it running: checks every 15 seconds
```

Check from `agents/`:

```bash
node src/ens/checkResolve.ts alice.queue.eth llama-70b.alice.queue.eth
```

**If a Hedera send says "below configured minimum gas price":** the minimum follows the HBAR price (1,900 gwei on
12-04, 2,100 on 12-05). Raise it for that one command: `make associate-usdc HEDERA_GAS=3000gwei`.

## 6. Cost

| Step | Chain | Gas |
|---|---|---|
| `create-agent` | Hedera | 2,069,575 |
| `QueueDirectory.list` | Hedera | 333,046 |
| `registerOperator` (with 6 records) | Sepolia | 8,939,930 |
| `registerService` (with 6 records) | Sepolia | 1,768,964 |

The Namer spent ~0.67 HBAR and almost no Sepolia ETH (the gas price there is a fraction of a gwei).

## 7. Tests

`cd agents && npm test`: 13 pass. They cover DNS encoding (the same vectors as Herit's), ERC-7930 addresses, the
data-URI round trip, refused files (bad label, duplicate service, web URI), and which records go to which name (11
setter calls for the test file, nothing but `setText` / `setAddress`). The contracts underneath were tested at checkpoints 7–9 (148 forge
tests).

## 8. Verified at the stop

- [x] alice created through the factory: `0x02B6…069E`, ERC-8004 #285, 1 USDC bond (tx `0xac84…e429`).
- [x] `alice.queue.eth` and `llama-70b.alice.queue.eth` resolve through the Universal Resolver, in viem, to her Hedera
      address `0x02b6…069e`.
- [x] `queue.price` = `0.002 USDC / 1k tokens`; `queue.model`, `agent-context` and `agent-endpoint[x402]` as in her file.
- [x] Both ENSIP-25 links read `1`; `QueueDirectory.serviceOf(namehash)` = token #1 → `0x02B6…069E`.
- [x] ARCHITECTURE §12: viem resolves coin type `2147483944` end to end.

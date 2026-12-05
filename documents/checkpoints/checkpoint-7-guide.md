# Checkpoint 7 — `AgentFactory` + `BondManager` (bond part)

Goes with [build-plan.md](../build-plan.md) Checkpoint 7.

**Goal.** One call creates an operator's agent: a quantum-safe `AgentAccount`, its entry in the public ERC-8004 agent
registry, and a USDC bond. The `OperatorCreated` event is what the Namer (checkpoint 10) listens for.

---

## 1. The picture

```
operator (alice) ── approve(BondManager, bond) ──► USDC
operator (alice) ── AgentFactory.create(pk, agentURI, bond)
                      ├─ predict the CREATE2 address; already there? → AlreadyCreated (cheap, clear)
                      ├─ new AgentAccount{salt: keccak(alice, pk)}(verifier, pk, USDC, ERC-8004, agentURI)
                      │     ├─ links USDC through HTS (0x167)
                      │     └─ IdentityRegistry.register(agentURI) → the account owns agent #N and is its agentWallet
                      ├─ emit OperatorCreated(alice, account, agentId, pk, bond, agentURI)
                      └─ BondManager.post(account, alice, bond) → pulls the USDC
```

## 2. Decisions

| Decision | Why |
|---|---|
| **The account registers itself**, from its constructor | `register()` makes the *caller* owner and `agentWallet`, and moving the NFT clears `agentWallet` (checkpoint 4). Mid-constructor the account has no code, so `_safeMint` doesn't call `onERC721Received`. Proven against the **live** registry on a fork (§4). |
| **Salt = keccak(operator, pk)** | The address is known before the call (`accountOf`), and nobody else can take an operator's address by deploying the same key first. |
| **Duplicate check before CREATE2** | A CREATE2 collision burns *all* the gas sent (1.04 billion gas in the test). On Hedera that is the operator's whole gas limit. The check fails cheaply with `AgentFactory__AlreadyCreated(account)`. |
| **The factory makes its `BondManager`** in its constructor | `BondManager.I_FACTORY = msg.sender`, so only this factory can post bonds. No address prediction, which behaves differently on Hedera (checkpoint 6: two addresses per contract). |
| **Bond in USDC**, filed under the account | Slashing (checkpoint 17) will repay buyers, who pay in USDC. The account is what buyers pay and spot checks accuse. |
| **`HederaTokens.associate`** library | `AgentAccount` and `BondManager` both link USDC; one copy of the HTS call. Its error is `HederaTokens__AssociateFailed(code)`. |
| **CEI in `create`** | The account is our own code. The event comes before the only outside call (the USDC pull). `post` updates the bond and emits before `safeTransferFrom`. `nonReentrant` on both. |

## 3. Contracts

- `src/AgentFactory.sol`: `create(pk, agentURI, bond)`, `accountOf(operator, pk, agentURI)`.
- `src/BondManager.sol`: `post(account, from, amount)` (factory only), `bondOf(account)`, `I_MIN_BOND`.
- `src/hedera/HederaTokens.sol`: `associate(token)`.
- `src/interfaces/IIdentityRegistry.sol`: the ERC-8004 functions we call.
- `src/AgentAccount.sol` now takes `(verifier, pk, usdc, identityRegistry, agentURI)` and stores `I_IDENTITY_REGISTRY`
  and `I_AGENT_ID`. `address(0)` for the registry skips registration (used by the unit tests).

## 4. Tests

Reorganised Herit-style at this checkpoint. `FORK=true forge test`: **86 pass** (85 without the network).

```
contract/test/
├── unit/          one rule per test, mocks for everything else
│   ├── AgentAccountTest.t.sol (24)  AgentFactoryTest.t.sol (13)  AgentFactoryForkTest.t.sol (1, FORK=true)
│   └── crypto/    SlhDsaSha2_128sTest.t.sol (11)  SlhDsaStepVerifierTest.t.sol (18, incl. 1 fuzz)
├── fuzz/          random inputs, 1,000 runs each; invariants over random call sequences
│   ├── AgentAccountFuzzTest.t.sol (5)  AgentFactoryFuzzTest.t.sol (4)
│   ├── BondManagerInvariantTest.t.sol (4 invariants)  handlers/FactoryHandler.sol
├── integration/   real SLH-DSA signatures from agents/, real step verifier
│   ├── AgentLifecycleTest.t.sol (3)  AgentAccountNobleTest.t.sol (4)  SlhDsaStepVerifierNobleTest.t.sol (2)
├── utils/         AccountMocks.sol  FactoryMocks.sol  Vectors.sol
└── fixtures/      noble-*.json, written by agents/src/**/write*Fixture.ts
```

| Kind | What it proves |
|---|---|
| **Fuzz: account** | any change to target, value or data is refused; any other chain id changes the message; only the next nonce works; a signed payment of any amount to any plain address arrives exactly once; ERC-1271 says yes only for the signed hash |
| **Fuzz: factory** | for any operator, key and registration file, `create` lands where `accountOf` says and the account owns its ERC-8004 entry; any bond at or above the minimum is taken in full; any bond below is refused and leaves no account; nobody but the factory can post |
| **Invariant** (256 runs × 50 calls = 12,800 random `create`s, 0 reverts) | USDC held = total bonds posted; each bond is exactly what was posted and ≥ the minimum; every account owns its own ERC-8004 entry with ids one per account; the bond manager's factory never changes |
| **Integration: lifecycle** | create through the factory → ERC-8004 entry + bond → the account is paid → a **real JS-made SLH-DSA signature** is verified in 2 steps → `execute` sends 2 USDC → replay refused. Also: someone who copies alice's **public** key into their own account can't use her signature |
| **Fork** | the same `create` against the **live** ERC-8004 registry on a Hedera testnet fork: agent #271 |

Settings in `foundry.toml`: fuzz 1,000 runs; invariant 256 runs × depth 50, `fail_on_revert`. Before a deploy,
`forge test --profile deep` runs 10,000 fuzz runs and 1,000 × 100 invariant calls.

```bash
cd contract
forge test                                  # everything except the fork
FORK=true forge test                        # plus the fork test
forge test --profile deep --match-path "test/fuzz/*"
```

## 5. Deploy (at checkpoint 10)

Hedera estimates **2,355,239 gas** for the factory (it also deploys `BondManager`, which links USDC). Minimum bond
on testnet: **1 USDC** (`1000000`).

**Step 1: deploy the factory.** Now `cd contract && make deploy-factory` (same command, kept in `contract/Makefile`).

```bash
cd contract
forge create src/AgentFactory.sol:AgentFactory \
  --rpc-url hedera_testnet --account queue-hedera-portal --broadcast \
  --gas-price 2000gwei --gas-limit 3500000 \
  --constructor-args 0xE61137F388DB84725338cD4376849893C1868cfE \
    0x8004A818BFB912233c491871b3d84c89A494BD9e \
    0x0000000000000000000000000000000000068cDa 1000000
```

Send me the `Deployed to:` address. I read its `I_BOND_MANAGER()` and check both on the mirror node.

**Step 2 (needs USDC, after the faucet resets): create alice through the factory.** I'll give the exact commands:
approve the `BondManager` for 1 USDC, then `create(alice's pk, agentURI, 1000000)`. alice's new account replaces the
checkpoint 6 one (which predates ERC-8004 registration).

## 6. Verified at the stop

- [x] `forge test` passes; the fork test passes against the live ERC-8004 registry.
- [x] The account is the owner and `agentWallet` of its ERC-8004 entry.
- [x] A duplicate `create` fails cheaply with `AgentFactory__AlreadyCreated`.
- [x] Unit, fuzz, invariant, integration and fork tests all pass (86).
- **Moved to checkpoint 10:** deploying the factory and creating alice live. The factory embeds `AgentAccount`'s code,
  which checkpoints 15 and 16 change, so an earlier deploy would be thrown away; the Namer (checkpoint 10) is the first
  thing that needs `OperatorCreated` live.

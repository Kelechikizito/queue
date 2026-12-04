# Deployments

Every deployed contract and the transactions that prove it. Testnet only.

## Hedera testnet (chain 296)

Explorer: `https://hashscan.io/testnet/transaction/<tx hash>` · Mirror node: `https://testnet.mirrornode.hedera.com/api/v1/contracts/results/<tx hash>`

### Live

| Contract | Address | Hedera ID | Deploy tx | Checkpoint |
|---|---|---|---|---|
| `SlhDsaStepVerifier` | `0xE61137F388DB84725338cD4376849893C1868cfE` | `0.0.11729964` | `0xbb82671eef9b726618a703f256737ebe341151f9d23a33ccc37b61a698d5ca25` | 2b |
| `AgentAccount` (alice) | `0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757` | `0.0.11733310` | `0x208b11f40f283237b5735766ad86b9b8b7b30810a3ec90d9a093cb34a64af04a` | 6 |

Deployer: `queue-hedera-portal` `0x87e388c48d5979c844f3db2e0d5014d0f2d755bf`.

**Proof transactions (checkpoint 2b):**

| What | Tx | Result |
|---|---|---|
| Valid signature, step 1 | `0x5fc602229b47a6592b02da3a2ab7ad7df87bac3ebd53aa4c124307e804b0d9d3` | `Stepped` |
| Valid signature, step 2 | `0x16fc4d087699660e20f991466349acf854d2f5c8eb63f9e2572c737385f992a0` | **`Verified`** |
| Tampered signature, step 1 | `0x2541481dbf01e15654dc9833b1c3f0092696b13dfdef6925ddff7579d8fde6a2` | `Stepped` |
| Tampered signature, step 2 | `0xbd14c9cc2330d53ad50a811daefcd3e7e3eaf4c390f8db7963ac0f65e036fa7c` | **`Rejected`** |

**First real money move (checkpoint 6).** alice's `AgentAccount` sent 1 HBAR to the deployer, allowed only by her
SLH-DSA key (`0xcec401aa…0c4f`). Relayer `0xb5c94EF3e675b8561A58777d00A93CD164CeF0C4` paid the gas: 2.59 HBAR for
the three transactions.

| What | Tx | Result |
|---|---|---|
| Fund the account, 5 HBAR (deployer) | `0x7f3e5d8a9712e9b6bec6d72488846190a797386d169614f9115fbed58b5b8948` | |
| Fund the relayer, 20 HBAR (deployer; creates the account) | `0x98f270cbd2666c5fc2d9834046b7233586fc1fe9aed9b32fbad31559fa6111d6` | |
| Signature step 1 (4 layers, 2,589 blocks) | `0x24736a3272e2aba958cb339fd6322a8020f9798726c6ecbd5ae1a8365b452897` | `Stepped`, gas 851,902 |
| Signature step 2 (3 layers, 1,737 blocks) | `0xf4e373ed6280862ec64c97ad45365937707f8be7b33541001de8bd8931eaa420` | **`Verified`**, gas 497,439 |
| `execute`: 1 HBAR to the deployer, nonce 0 | `0x317612b442228a605ad24ccf4d38265798f126b04d605bcda1da00642177aef3` | **1 HBAR moved**, gas 67,340 |
| Same call again | (simulated) | refused: `AgentAccount__WrongNonce(1, 0)` |

### Retired

Kept as evidence of the SHA-256 cap finding (checkpoint 2). Deployer: `queue-hedera` `0x23Ea13c1262122c787387f147093Fd05Dc20d4C6`.

| Contract | Address | Hedera ID | Deploy tx |
|---|---|---|---|
| `SlhDsaVerifier` (one transaction) | `0x851138e2d612EDc700978e352DcAf7375f8de3fa` | `0.0.11729601` | `0xba701cd06e9cdc7c1fee0c48af1a8b769bb14a96cfb0ee7d920cd87469b7bfaf` |
| `SlhDsaProbe` | `0x3b4D32f9AF2712531F3C642E1bB8307B223f553F` | `0.0.11729602` | `0x5f53c3a4e54af3e2e1cbacac44e63a2e8dd2bbdae55eb420d2cc300afad30d3c` |

Failed one-transaction check, `INSUFFICIENT_GAS` from the SHA-256 cap: `0x3aa229a406d5b15d6c06ad75fa4b3984e23ecf2676468592ffb5126ecf0433b6`.

## Sepolia (chain 11155111)

| Name | Owner | Expires | Registry |
|---|---|---|---|
| `queue.eth` (ENSv2) | `0xDBC29E79b2B3b62C015AB598D0bb86681313d90F` | 2027-12-04 10:14 UTC | `.eth` registry `0xd4eb…a8b4`, the set the Universal Resolver reads |

Registered 2026-12-04, tx [`0xb1bae5ac…94b5`](https://sepolia.etherscan.io/tx/0xb1bae5ac781f86a0c4cf4d67454d366c874528097a05741d52e7bef2417294b5)
(block 12271923, 8.000021 MockUSDC). ENS contracts: `contract/lib/contracts-v2/contracts/deployments/sepolia` at
`07e55a05`. Path a lookup takes: Universal Resolver `0xeEeE…EeEe` → root `0xb458…c43f` → `.eth` `0xd4eb…a8b4`.

### Retired

| Name | Why |
|---|---|
| `queue.eth` in `.eth` registry `0x67b7…3f19` (older set, registrar `0xa444…5a30`) | Registered first, same day. The Universal Resolver doesn't read that set, so names there don't resolve in viem, wallets or the ENS app. Left to expire. |

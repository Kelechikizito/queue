# Deployments

Every deployed contract and the transactions that prove it. Testnet only.

## Hedera testnet (chain 296)

Explorer: `https://hashscan.io/testnet/transaction/<tx hash>` · Mirror node: `https://testnet.mirrornode.hedera.com/api/v1/contracts/results/<tx hash>`

### Live

| Contract | Address | Hedera ID | Deploy tx | Checkpoint |
|---|---|---|---|---|
| `SlhDsaStepVerifier` | `0xE61137F388DB84725338cD4376849893C1868cfE` | `0.0.11729964` | `0xbb82671eef9b726618a703f256737ebe341151f9d23a33ccc37b61a698d5ca25` | 2b |

Deployer: `queue-hedera-portal` `0x87e388c48d5979c844f3db2e0d5014d0f2d755bf`.

**Proof transactions (checkpoint 2b):**

| What | Tx | Result |
|---|---|---|
| Valid signature, step 1 | `0x5fc602229b47a6592b02da3a2ab7ad7df87bac3ebd53aa4c124307e804b0d9d3` | `Stepped` |
| Valid signature, step 2 | `0x16fc4d087699660e20f991466349acf854d2f5c8eb63f9e2572c737385f992a0` | **`Verified`** |
| Tampered signature, step 1 | `0x2541481dbf01e15654dc9833b1c3f0092696b13dfdef6925ddff7579d8fde6a2` | `Stepped` |
| Tampered signature, step 2 | `0xbd14c9cc2330d53ad50a811daefcd3e7e3eaf4c390f8db7963ac0f65e036fa7c` | **`Rejected`** |

### Retired

Kept as evidence of the SHA-256 cap finding (checkpoint 2). Deployer: `queue-hedera` `0x23Ea13c1262122c787387f147093Fd05Dc20d4C6`.

| Contract | Address | Hedera ID | Deploy tx |
|---|---|---|---|
| `SlhDsaVerifier` (one transaction) | `0x851138e2d612EDc700978e352DcAf7375f8de3fa` | `0.0.11729601` | `0xba701cd06e9cdc7c1fee0c48af1a8b769bb14a96cfb0ee7d920cd87469b7bfaf` |
| `SlhDsaProbe` | `0x3b4D32f9AF2712531F3C642E1bB8307B223f553F` | `0.0.11729602` | `0x5f53c3a4e54af3e2e1cbacac44e63a2e8dd2bbdae55eb420d2cc300afad30d3c` |

Failed one-transaction check, `INSUFFICIENT_GAS` from the SHA-256 cap: `0x3aa229a406d5b15d6c06ad75fa4b3984e23ecf2676468592ffb5126ecf0433b6`.

## Sepolia (chain 11155111)

| Name | Owner | Expires |
|---|---|---|
| `queue.eth` (ENSv2) | `0xDBC29E79b2B3b62C015AB598D0bb86681313d90F` | 2027-12-04 |

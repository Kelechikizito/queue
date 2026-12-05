# Deployments

Every deployed contract and the transactions that prove it. Testnet only.

## Hedera testnet (chain 296)

Explorer: `https://hashscan.io/testnet/transaction/<tx hash>` · Mirror node: `https://testnet.mirrornode.hedera.com/api/v1/contracts/results/<tx hash>`

### Live

| Contract | Address | Hedera ID | Deploy tx | Checkpoint |
|---|---|---|---|---|
| `SlhDsaStepVerifier` | `0xE61137F388DB84725338cD4376849893C1868cfE` | `0.0.11729964` | `0xbb82671eef9b726618a703f256737ebe341151f9d23a33ccc37b61a698d5ca25` | 2b |
| `AgentAccount` (alice, through the factory; ERC-8004 #285, bond 1 USDC) | `0x02B6cC30dF2e3d1F3A64f5C220e958542706069E` | | `0xac84036d624b47dd5d9f4385a052d1b2b87c44fd4835b8967147b170cb23e429` (2.07M gas) | 10 |
| `AgentAccount` (alice, checkpoint 6, made directly; replaced by the one above) | `0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757` | `0.0.11733310` | `0x208b11f40f283237b5735766ad86b9b8b7b30810a3ec90d9a093cb34a64af04a` | 6 |
| `AgentFactory` (min bond 1 USDC) | `0x198ECb0773E1e56411577596dD88D41D617206B0` | `0.0.11735605` | `0x9984ce674d4fc48a2243521c4b2d5689440b724d06b0dd7dee8a7e0556f1bc0f` | 10 |
| `BondManager` (made by the factory; USDC linked) | `0x98aB1Ec558274fA9cBaD341ae381A17360a23a7C` | `0.0.11735606` | same tx | 10 |
| `QueueDirectory` (owner: deployer, authority: Namer `0x2409…Bd29`) | `0x15e7eaEa79ae38f93A2F869ED3811BCAd1aC0723` | `0.0.11735571` | `0x683d6f9849631cf409797b0cd93e3d1845c0c773afc61b700aca24550f454610` | 10 |
| `ChannelEscrow` (owner + treasury: deployer, fee 1%, USDC linked) | `0x4c109B711E59fa9ca08591873AC1469B0329DAd9` | `0.0.11737066` | `0x6739eedc8115bff2639727148f36fb7ca4c6330698b9ef57dc93053970fd8d2a` (2.06M gas) | 11 |

Deployer: `queue-hedera-portal` `0x87e388c48d5979c844f3db2e0d5014d0f2d755bf` (`0.0.11718963`).

**HCS topics.**

| Topic | For | Submit key | Checkpoint |
|---|---|---|---|
| [`0.0.11740177`](https://hashscan.io/testnet/topic/0.0.11740177) | llama-3b.alice.queue.eth receipts | relayer `0.0.11734045` | 12 |

**alice signs up (checkpoint 10).**

| What | Tx | Result |
|---|---|---|
| Deployer links USDC (`associate()`, HIP-719) | `0xf3145e52d237f711d57ee68234a6f86cc6d020ff2c3559432b9c980663cde95d` | 726,488 gas |
| Circle faucet, 20 USDC | `0.0.11920-1796429239-704728341` | balance 20 USDC |
| Approve the BondManager for 1 USDC | `0x88606d9f0908af52a97e352e27c9b5a7a684f4938b40ce0cd53a0e0a0f8ae487` | |
| `AgentFactory.create`: account + USDC link + ERC-8004 #285 + bond | `0xac84036d624b47dd5d9f4385a052d1b2b87c44fd4835b8967147b170cb23e429` | 2,069,575 gas (node estimate 2.19M) |
| Namer: `QueueDirectory.list` llama-70b.alice.queue.eth → token #1 | `0x8cc9b3c56152aaf8310aa6da9b58b73f8f7f549c82780a18166f17bb6905a4ba` | 333,046 gas |

**alice publishes llama-3b (checkpoint 12).** Her PQ key signs `IdentityRegistry.setAgentURI(285, …)`; the Namer
follows the `URIUpdated` event.

| What | Tx | Result |
|---|---|---|
| Signature step 1 (4 layers, 2,589 blocks) | `0xd00a2fb9c6e2441a6dbb5fe84aca789c04879923be7544a95c94c9b589abdff8` | `Stepped`, gas 851,776 |
| Signature step 2 (3 layers, 1,647 blocks) | `0xc6e5d9b80f48bb39242e481e790558be7b16cc27eff65d34467a0bba2a21e93b` | **`Verified`**, gas 478,212 |
| `execute`: `setAgentURI` (alice's nonce 0) | `0x25082ff53b71e19127dec5a323a5e82e0d377c8de3b87578b5576572e1aca9a0` | file now lists llama-70b, llama-3b; gas 404,745 |
| Namer: `QueueDirectory.list` llama-3b.alice.queue.eth → token #2 | `0x9b765161a92802ff44b93c0612d281e0128843e16802f1fb2cab4722844ca31f` | |
| Namer: `registerService` llama-3b on Sepolia (incl. `queue.hcs-topic` 0.0.11740177) | `0x50e4a8059214216ae0ff75ba46a8cc9b11a338b6964b0f005d79594e99bbd292` | |

Minimum gas price was 2,100 gwei on 2026-12-05 (1,900 the day before); the Makefile sends 2,500.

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

### Live contracts

| Contract | Address | Deploy tx | Checkpoint |
|---|---|---|---|
| `QueueRegistrar` (owner `0xDBC2…d90F`, Namer `0x2409…Bd29`) | `0x284BFa7c48B6C556c0084881965Bfff0837423B6` | `0xb5ac51b20f2924c009ce3dcf25e8e1ef5317fbc1e344f669364c097bdbd34f55` (14.81M gas) | 10 |
| `queue.eth`'s registry (UserRegistry proxy, made by the registrar) | `0x31be2B83BdC5a11E863265a66252652f9cDf5a3B` | same tx | 10 |

`queue.eth`'s subregistry set to it: tx `0x8bd036d5c7d5aa9f5bdad4f34f895e5e92fc18c1bda6d48e6931d48c595b06e9`.
First attempt ran out of gas (Foundry under-prices new state on Sepolia), txs `0x05088ab7…f2d8` and `0x9ad47c7a…e2`;
nothing was created. `registerOperator` estimates 7.36M gas on Sepolia.

### Names (made by the Namer `0x2409…Bd29`, checkpoint 10)

| Name | Resolves to (Hedera, coin type 2147483944) | Tx | Gas |
|---|---|---|---|
| `alice.queue.eth` (resolver `0xfE69…1862`) | `0x02B6…069E` | [`0xb58e3b42…985d`](https://sepolia.etherscan.io/tx/0xb58e3b4269a9536d57c3b97e241c8188b1a12b4377a48dbf949dca73cc9f985d) (block 12272648) | 8,939,930 |
| `llama-70b.alice.queue.eth` | `0x02B6…069E`, `queue.price` = `0.002 USDC / 1k tokens` | [`0xd2a09898…42e4`](https://sepolia.etherscan.io/tx/0xd2a098982ad9ddf2d9b6b861c08f696a4b1c5de6e96bc250be33585b62a542e4) (block 12272649) | 1,768,964 |

### Retired

| Name | Why |
|---|---|
| `queue.eth` in `.eth` registry `0x67b7…3f19` (older set, registrar `0xa444…5a30`) | Registered first, same day. The Universal Resolver doesn't read that set, so names there don't resolve in viem, wallets or the ENS app. Left to expire. |

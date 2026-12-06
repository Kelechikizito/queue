# Deployments

Every deployed contract and the transactions that prove it. Testnet only.

## Hedera testnet (chain 296)

Explorer: `https://hashscan.io/testnet/transaction/<tx hash>` · Mirror node: `https://testnet.mirrornode.hedera.com/api/v1/contracts/results/<tx hash>`

### Live: final deployment (checkpoint 22, 2026-12-06)

Deployer `0x87e3…55bf` (`0.0.11718963`). The step verifier `0xE611…cfE` (`0.0.11729964`) is kept from checkpoint 2b.

| Contract | Address | Hedera ID | Deploy tx |
|---|---|---|---|
| `QueueDirectory` | `0x7c3A6BbC65A5b590335984cE671cA579F17E8367` | `0.0.11754238` | `0x7c376935d65c2f771a82e9afd49148a693ce76f45ec0a5465f81815e1296dc5f` |
| `ChannelEscrow` | `0x238eaBb45a18E2D0eBC06e5B2c1966Aa938Fcb39` | `0.0.11754245` | `0x1500c16cf9b071863b092fdfe23da1b683726e6f1ffab0298f224acaa4cca0fc` |
| `AgentFactory` + `BondManager` (one tx) | `0xe416E3c25F5F041607FC0e760EB7ECa0f6E1CfA0`, `0x0a290ec6A169850D927163E8448Efe384eBE110E` | `0.0.11754260`, `0.0.11754261` | `0x1e70bb173e803d8ea8967fbbefa84181a43114233f22560c7ff436c287c58691` |
| alice's `AgentAccount` (ERC-8004 #457) | `0x7386734539BEF29b2C35b169d08B788d53c9f173` | `0.0.11754451` | `0x201011db536c037dc0758b146d337993c35c742cda4fe12b2d304646d7a54140` |
| mallory's `AgentAccount` (ERC-8004 #458) | `0x799912da86993c0EEdA068CB991E93900684F03C` | `0.0.11754469` | `0xc6039c45cf77041fa7150c849d1c2f23cc9dc803707eee6c2add5c721eed1b72` |
| bob's `AgentAccount` (ERC-8004 #459, passkey guardian) | `0x04f8D847755984320aDAA691cAcAE5bb6f00Fb79` | `0.0.11754553` | `0xf808199d9c4a1bfb03168e9f58e37d9045d825d838a82c3f23ff3ca235093a61` |

| What | Tx |
|---|---|
| Namer lists `llama-70b.alice` #1, `llama-3b.alice` #2, `chat.mallory` #3, `research.bob` #4 | `0x1568d0bb8ec7dbc501bbafb4f64a7f19de82eb850a5ce499bb6588b7e7a440aa`, `0x7235c6b52c91d1214d489de427073906579e66c11b576a63d13ec74a8a444dc6`, `0xfb142d202c0c9df0955aea3394d060da753ede0795da9afe99924ef72a819bf8`, `0xdc63add0f3d818b5fc5ccc8fdd06344f859bd163f0a8e80efb47b3a7fb7c9ee6` |
| bob: `execute` approvals (relayer gas allowance, escrow) | `0xf4b4a4fe9499c2e606b6393774d2c60d95777819a19e37ef329e58e0c2b5b359`, `0xcc88c42d0a8153153889baa686d83c0ebeffa468b03fc4fdd6dd2af175a29d6f` |
| bob: `execute` opens channel 1 to alice | `0xf48faba35ffdd5672b9cf8f4e9882d332eb4bb99829a87b23303989b8bd18b77` |
| A buyer (the hosted demo wallet `0.0.11754093`) pays bob 0.01 USDC, x402 `exact` | `0.0.11744388@1796528371.421180826` |

HCS topics: alice `0.0.11754374`, bob `0.0.11754375`, mallory `0.0.11754383`.

Sepolia: `QueueRegistrar` `0xD739Ffb80d636722EcCB9c836bb8b0Af35CA425f`. The Namer named `alice.queue.eth`
(`0x646151a9cdbd82860a1892002b2ebcd4235b6a64157c1cfde13e17c17598ca15`), `llama-70b.alice` (`0xd29c740be8e22adde5b50859cc9c6fb4111c1c7a2919567b40d1ffa4e4b9c5e9`),
`llama-3b.alice` (`0x516898fb67074539892da176783da9a38b45c65b9839f82a2571b4b2231b1b44`), `mallory.queue.eth`
(`0xda77560e6156e0daa6c9031ee65823fbff01e865a12c0be3613eb328c2f6c7b7`), `chat.mallory` (`0xe8678dfa56eaaf2f98bc2401079033d97b3f7d2e4030e71c8fac361913d9ca30`),
`bob.queue.eth` (`0x28bc1f31317e85004baa555413f31ea5ffd4181f9de6fdb708055679c0ab9ef7`) and `research.bob`
(`0x57c0ca590595979614faf63405cd1adc10dacd09f95485f9371417d216b1ea7d`).

### Earlier deployments (checkpoints 2b–21)

| Contract | Address | Hedera ID | Deploy tx | Checkpoint |
|---|---|---|---|---|
| `SlhDsaStepVerifier` | `0xE61137F388DB84725338cD4376849893C1868cfE` | `0.0.11729964` | `0xbb82671eef9b726618a703f256737ebe341151f9d23a33ccc37b61a698d5ca25` | 2b |
| `AgentAccount` (alice, through the factory; ERC-8004 #285, bond 1 USDC) | `0x02B6cC30dF2e3d1F3A64f5C220e958542706069E` | | `0xac84036d624b47dd5d9f4385a052d1b2b87c44fd4835b8967147b170cb23e429` (2.07M gas) | 10 |
| `AgentAccount` (bob, buyer, through the factory; ERC-8004 #327, bond 1 USDC) | `0x1d0D858b3FE9DD4b73EC5c69587a36f353882bd7` | `0.0.11741671` | `0xb8b06a1bbb3e2ac9a4c4b364d67d19082155ae139553203411f79197b15e3582` (1.88M gas) | 13 |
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
| [`0.0.11743012`](https://hashscan.io/testnet/topic/0.0.11743012) | research.bob.queue.eth sales (receipt + revenue, cost, receipts bought) | relayer `0.0.11734045` | 14a |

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

**The first paid loop (checkpoint 13).** bob signs up, opens a channel to `llama-3b.alice.queue.eth`, makes 3 paid
calls, and alice settles. Every call is PQ-signed (SLH-DSA, checked in 2 steps on the step verifier).

| What | Tx | Result |
|---|---|---|
| Fund the relayer, 30 HBAR (deployer) | `0x1fcad97ffb48fb5de94a12dc2c9989cc6de597ef620511f3fc1a177f959d3776` | |
| Approve the BondManager for 1 USDC | `0x368f5d7a5f52499da898f6f2cd2ce1b5c2bd92f5d27d40a762e7f3e498077df3` | |
| `AgentFactory.create` for bob | `0xb8b06a1bbb3e2ac9a4c4b364d67d19082155ae139553203411f79197b15e3582` | account `0x1d0D…2bd7`, ERC-8004 #327; the Namer named `bob.queue.eth` (resolver `0x6a02…813F`) |
| Send bob 1 USDC (deployer) | `0xd32257d09a18f59c648af4fa3f72d4e7d616403fad1174ef560f2e4bc6948e10` | |
| bob: signature steps for `approve` | `0x0ed0bb7453022d585e10a1a56557fac4d457a1eacae8622de619c855bab270a6`, `0x40427e6c3c8cb440bdfc2d668891607a9f90ea16badec8b38c21bdfec982f777` | **`Verified`** |
| bob: `execute` USDC.approve(escrow, 5 USDC), nonce 0 | `0xce3a8c1fccb4d3131972b59adc36d7247302707d2a71e9bd6fc5d6b019ad5b7f` | gas 770,183 |
| bob: signature steps for `open` | `0x8672914a5f45695c86305ed25e9f48d2e97fa5618bbb0133a62fdda8cc3e36e0`, `0x49aa4bb1664fc36a9f50b054d686e92acccd83221c9f5704d877a9151ca0edb3` | **`Verified`** (PQ check: the buyer's open) |
| bob: `execute` ChannelEscrow.open, nonce 1 | `0x21c62fd58f4c6bf5a8ce93805d797256e1b89d5889a150790b2705991871161a` | **channel 1**, 0.5 USDC for 1 day; gas 178,054 |
| 3 paid calls (no gas) | HCS [`0.0.11740177`](https://hashscan.io/testnet/topic/0.0.11740177) messages #1–#3 | charged 94 + 82 + 160 = 336 units; newest voucher 726 |
| bob's last voucher, checked in steps (ERC-1271) | `0xb30841f96f1b2650a366ec3a9c3d57e853efd2d88829ed132444109831f8a109`, `0x23a9008bab5658bb0aeb907e59056096ced80639572d4da1dbd767e3b6542547` | **`Verified`** (PQ check: the voucher) |
| alice: signature steps for `close` | `0x0cfe27449d1f5b283889d08ece3e5444edfe9c925b0d39a0c9198db2e92d0363`, `0xc89f4956b5a4374eccc1fd8e1f78311e207095a0210845c78dbc4366c3a5821e` | **`Verified`** (PQ check: the provider's close) |
| alice: `execute` ChannelEscrow.close(1, 726), nonce 1 | `0x979db7f4c0085003a015612b49e38f06fa76dad18c407e9f4541e4c83d9de495` | `Closed`: alice 719, treasury 7, bob 499,274 back; gas 126,101 |
| bob: `open` again (a second `make buy`), nonce 2 | `0xe8e6c9255e0f2d065c0ba4695331c257f76859b2e9a474bbb3333ee5dc006af4` | **channel 2**, 0.5 USDC, still open; HCS #4–#6 |

**bob publishes research (checkpoint 14a).** bob's PQ key signs `IdentityRegistry.setAgentURI(327, …)`; the Namer
follows the `URIUpdated` event.

| What | Tx | Result |
|---|---|---|
| `execute`: `setAgentURI` (bob's file now lists research) | `0x014d75c8522006b26bed70420592628c91b11ac972a4699b057c1a19219c4ae2` | `URIUpdated` |
| Namer: `QueueDirectory.list` research.bob.queue.eth → token #3 | `0xba2bf63c92b0990dd7f5c3ff6fe5d942c036983f81a86c9565606563585c28ac` | |
| Namer: `registerService` research on Sepolia (price `0.01 USDC / call`, `queue.hcs-topic` 0.0.11743012) | `0xc6f738982c7e9706e61adcaef02cd7d35cda7a451a6c0340b9b13785640e386f` | resolves to bob's account `0x1d0D…2bd7` |

**carol, a plain wallet buyer (checkpoint 14a).** `0x3403D4f0b300f82456F6acea9CDBDD98270C05A2` (`0.0.11743453`), an ordinary
ECDSA key in `agents/.keys/carol-wallet.json`: the stand-in for an outside team's agent.

| What | Tx | Result |
|---|---|---|
| Fund carol, 20 HBAR (deployer; creates her account) | `0x8131f6a8f47e00b500c0cd46d5b752f6b61479b7f507b85fff9c3e7d0990f3ab` | `0.0.11743453` |
| carol links USDC (`associate()`, HIP-719) | `0x2ad11a13f7607ccdc9cfdec913436d64dbbd936953b486c80a55bd77840d176d` | |
| Send carol 1 USDC (deployer) | `0x2752a1cea5eaabfaec86727d3c0ae03cd448ea9d96b2d8fbc8fa73007f6abc32` | balance 1 USDC |

**The first resale (checkpoint 14a).** carol (plain wallet) pays `research.bob.queue.eth` 0.01 USDC a question; bob's
swarm buys the work from `llama-3b.alice.queue.eth` on his channel 2 (PQ vouchers), 5 calls a question.

| What | Tx / where | Result |
|---|---|---|
| carol: USDC.approve(escrow, 5 USDC) | `0xc869e9ed776868d10ce2d87f66b6339fd539616810807478fbad516da07c9d44` | gas 727,020 |
| carol: `ChannelEscrow.open` | `0xee53f5adaca15e9a868466afd1d20dc4680c3943fa9df7388c2738fd2b2be4ab` | **channel 3**, 0.5 USDC for 1 day; gas 153,827 |
| 3 research answers (no gas) | bob's HCS [`0.0.11743012`](https://hashscan.io/testnet/topic/0.0.11743012) #1–#3 | each line: revenue 10,000, cost 2,198 / 2,002 / 1,970, the 5 alice receipts bought |
| bob's 15 purchases from alice (no gas) | alice's HCS [`0.0.11740177`](https://hashscan.io/testnet/topic/0.0.11740177) #7–#21, channel 2 | |
| Margin | `make margin` | revenue 0.030000, cost 0.006170, **margin 0.023830 USDC** (before fees) |
| bob settles channel 3: carol's ECDSA voucher, then bob's PQ-signed `close` (steps `0xf445f82c…3656`, `0xcca68046…7058`) | `0x780b37e0c95924f1ffbc60603e9d1dc8b1f8b00102d305366e69ed086adff38b` | `Closed`: bob 29,700, treasury 300, carol 470,000 back |
| alice settles channel 2: bob's voucher (steps `0x44f03dda…f9f8`, `0x87f1fcef…af2d`), alice's `close` (steps `0xd07aff6b…b6fa`, `0x85ab696a…4570`) | `0x0431bed27d66f820af235f8acd58e01f658b0c2e509490050f72e3daa6234543` | `Closed`: voucher 9,280 (spent 6,506) → alice 9,188, treasury 92, bob 490,720 back |

Balances after (USDC units): bob `0x1d0D…2bd7` **1,019,694** (started with 1,000,000), alice `0x02B6…069E` 9,907, carol
`0x3403…05A2` 970,000. bob's research margin, settled: 29,700 in − 8,944 out (channel 2's 9,280 minus the 336 from
checkpoint 13's second run) = **20,756 units (0.020756 USDC)** on 3 answers.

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

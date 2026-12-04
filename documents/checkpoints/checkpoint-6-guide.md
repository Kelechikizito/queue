# Checkpoint 6 — First real money move

Goes with [build-plan.md](../build-plan.md) Checkpoint 6.

**Goal.** On Hedera testnet, alice's `AgentAccount` sends real USDC, and only because her quantum-safe key signed that
exact transfer. The proof is a HashScan link.

---

## 1. Who does what

| Who | Holds | Can |
|---|---|---|
| **you** (`queue-hedera-portal`, `0x87e3…55bf`) | your keystore | deploy the account, fund it, fund the relayer |
| **alice's agent** | SLH-DSA key in `agents/.keys/alice.json` | sign calls for the account. Nothing else |
| **the relayer** (`0xb5c9…F0C4`) | ECDSA key in `agents/.keys/relayer.json` | pay gas and carry signed calls. **Cannot** move the account's money |

Both keys were made by `node src/keys.ts alice`. `agents/.keys/` is git-ignored. Testnet only.

alice's PQ public key: `0xcec401aa8d222d83ff336c9e45fa8f50c034550910211eacd6c1bcdfa0410c4f`

## 2. What we learned before deploying

- **Hedera links tokens by itself here.** Your account and our contracts show `max_automatic_token_associations = -1`
  (unlimited) on the mirror node. USDC would arrive even without the constructor's association. We keep it anyway:
  it makes the account ready before any USDC arrives and tests the HTS path we'll need for `ChannelEscrow`.
- **Hedera's estimate accepts the association**: 1,453,408 gas with USDC, 655,748 without.
- **`forge script` can't deploy it.** It runs the script on a local copy first, and Hedera's token service
  (`0x167`) doesn't exist there: `AgentAccount__AssociateFailed(-1)`. `forge create` sends straight to Hedera.

## 3. Your steps

Run from `contract/`. Each `cast`/`forge` command asks for your keystore password.

**Step 1: deploy alice's account.**

```bash
cd contract
forge create src/AgentAccount.sol:AgentAccount \
  --rpc-url hedera_testnet --account queue-hedera-portal --broadcast \
  --gas-price 2000gwei --gas-limit 2000000 \
  --constructor-args 0xE61137F388DB84725338cD4376849893C1868cfE \
    0xcec401aa8d222d83ff336c9e45fa8f50c034550910211eacd6c1bcdfa0410c4f \
    0x0000000000000000000000000000000000068cDa
```

Copy the `Deployed to:` address. Below it's `ACCOUNT`:

```bash
export ACCOUNT=0x...   # the address forge printed
```

**Step 2: get test USDC.** Open https://faucet.circle.com, pick **Hedera Testnet**, paste your Hedera account
ID **`0.0.11718963`** (the faucet refuses the `0x…` form; it is the same account), and request USDC. Check it arrived:

```bash
cast call 0x0000000000000000000000000000000000068cDa "balanceOf(address)(uint256)" \
  0x87e388c48d5979c844f3db2e0d5014d0f2d755bf --rpc-url hedera_testnet
```

(6 decimals: `10000000` = 10 USDC.)

**Step 3: put 5 USDC in alice's account.**

```bash
cast send 0x0000000000000000000000000000000000068cDa "transfer(address,uint256)" $ACCOUNT 5000000 \
  --rpc-url hedera_testnet --account queue-hedera-portal --gas-price 2000gwei
```

**Step 4: give the relayer 20 HBAR for gas.** (On Hedera's JSON-RPC, `1ether` means 1 HBAR.)

```bash
cast send 0xb5c94EF3e675b8561A58777d00A93CD164CeF0C4 --value 20ether \
  --rpc-url hedera_testnet --account queue-hedera-portal --gas-price 2000gwei
```

**Step 5: send me `ACCOUNT`.** I run the relayer:

```bash
cd agents
node src/relayer/sendUsdc.ts $ACCOUNT 0x87e388c48d5979c844f3db2e0d5014d0f2d755bf 1
```

It signs "send 1 USDC to you" with alice's key, verifies it in 2 steps, then calls `execute`. Your USDC goes up by 1.

## 4. What the relayer does (`agents/src/relayer/relay.ts`)

1. Checks the account's `publicKey()` is alice's, and reads its nonce.
2. Builds the message (`executeMessage`, the same bytes as `messageOf`) and signs it under `CTX_EXECUTE` (~1.7 s).
3. Plans the signature into steps under 3,000 SHA-256 blocks each.
4. `start`, then `resume` until the verifier emits `Verified`.
5. `execute(USDC, 0, transfer(to, amount), nonce)`.

Every transaction is estimated first (so a revert shows its reason) and sent with 1.5× the estimate.

## 5. Verified at the stop

- [x] `AgentAccount` deployed at `0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757` (`0.0.11733310`), with USDC associated
      in its constructor: the mirror node lists `0.0.429274` with `automatic_association: false`. So HTS association
      from a constructor works on Hedera.
- [x] Money moved out only through `execute`, with a PQ signature verified in 2 steps:
      https://hashscan.io/testnet/transaction/0x317612b442228a605ad24ccf4d38265798f126b04d605bcda1da00642177aef3
      (1 HBAR; the USDC faucet hit its limit, see §6).
- [x] The same signed call sent again is refused: `AgentAccount__WrongNonce(1, 0)`.
- [x] Addresses and links in `documents/deployments.md`.
- [ ] Same move with USDC: `node src/relayer/sendUsdc.ts $ACCOUNT <to> 1` once the account holds USDC.

## 6. What we learned live

- **Two addresses per contract.** alice's account is `0x8426…4757` (its EVM address) and also `0x…b3093e` (its
  Hedera ID `0.0.11733310` as an address). `address(this)` is the EVM one, so signed messages must use it. The relayer
  now compares its message with the contract's own `messageOf` before signing and refuses on a mismatch.
- **Cost.** Signing 1.0 s; step 1 851,902 gas, step 2 497,439, `execute` 67,340. The relayer paid 2.59 HBAR in
  total. The step verifier dominates: this is why vouchers (checkpoint 11) check one signature per channel, not per
  call.
- **The minimum gas price moves** with the HBAR price: 1,830 gwei earlier today, 1,900 now. We send 2,000.
- **The Circle faucet wants `0.0.x` IDs** and allows one request every 2 hours. The first request never reached
  `0.0.11718963`.
- **Sending HBAR to a new address creates its account**, which costs more gas (607,855 for the relayer's funding).

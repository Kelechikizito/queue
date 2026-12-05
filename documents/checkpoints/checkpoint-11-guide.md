# Checkpoint 11 — `ChannelEscrow`

Goes with [build-plan.md](../build-plan.md) Checkpoint 11.

**Goal.** A buyer locks USDC once, then pays many times without gas. The provider settles once, with the newest
voucher.

---

## 1. Understand first: running totals

A voucher doesn't say "here is 0.002 USDC for this call". It says **"on channel 1, for `llama-70b.alice.queue.eth`, I owe
a total of 3 USDC so far"**. Each one replaces the last.

```
call 1   voucher: total 0.002     ← alice could settle with this…
call 2   voucher: total 0.004     ← …or this…
  …
call 1500 voucher: total 3.000    ← …but she uses the newest: it pays the most
```

So alice keeps only the newest voucher, and bob can't "spend the same voucher twice": there is nothing to spend, only
a total that keeps going up. This is also why vouchers need no nonce.

The voucher names the channel and the service's namehash. A voucher for one channel can't be used on another, and
every payment is tied to the name bob looked up.

## 2. The contract

| Function | Who | What |
|---|---|---|
| `open(serviceNode, payee, amount, duration)` | the buyer (its `AgentAccount`, or any wallet) | Locks `amount` USDC for 1 hour to 30 days. Refuses a service `QueueDirectory` doesn't list, and any `payee` other than the one it lists. |
| `close(channelId, cumulativeAmount, signature)` | **only the payee**, before expiry | Checks the buyer signed that total. Pays the payee the total (capped at the deposit) minus the fee, the treasury the fee, and the buyer the rest. |
| `timeout(channelId)` | anyone, after expiry | The whole deposit goes back to the buyer. |
| `setFee`, `setTreasury` | the owner (`Ownable2Step`) | Fee at most 5%. A change applies only to channels opened afterwards. |
| `voucherDigest(channelId, total)` | view | What the buyer signs. |

## 3. How a voucher is checked

The voucher is an **EIP-712** message: `Voucher(uint256 channelId, bytes32 serviceNode, uint256 cumulativeAmount)`
in the domain `Queue ChannelEscrow`, version 1, this chain, this escrow. The escrow checks it with OpenZeppelin's
`SignatureChecker`:

| Buyer | How the escrow checks |
|---|---|
| **`AgentAccount`** (post-quantum) | It asks the account through **ERC-1271**. The account says yes only if its SLH-DSA key signed that digest under `CTX_ERC1271`, which the relayer checked beforehand in steps on `SlhDsaStepVerifier`. No ECDSA anywhere. |
| plain wallet (an outside agent, checkpoint 14) | ECDSA, like any EIP-712 signature. |

JS: `agents/src/channel/voucher.ts` builds the same digest. `voucher.test.ts` works it out by hand from EIP-712's
definition, and `ChannelVoucherNobleTest` checks it against the contract.

## 4. Decisions

| Decision | Why |
|---|---|
| **Only the payee can close** | bob also holds every older, smaller voucher. If he could close, he'd settle with the smallest. |
| **Close until expiry, timeout only after** | A sharp line: no race between alice settling and bob taking everything back. |
| **Anyone can call `timeout`** | The money only ever goes to the buyer, so a relayer can do it without bob's PQ signature. |
| **The buyer passes the payee it resolved from ENS** | `open` checks it against `QueueDirectory`. If ENS and the directory disagree (stale name, wrong answer), nothing is locked. |
| **The fee is kept with the channel** | The owner can't change a deal already made. |
| **A voucher above the deposit pays the deposit** | bob promised at least that much. Reverting would leave alice holding a voucher she can't use. |
| **A debt survives delisting** | If alice's service is pruned (checkpoint 17), she can still settle what bob already signed for. |
| **`AgentAccount` and wallets both work** | Outside agents (checkpoint 14) pay with ordinary wallets. Queue's own agents stay post-quantum. |
| **Zero amounts are skipped** | Hedera's token service may refuse a 0-USDC transfer. |
| **Approve once, then open** | An `AgentAccount` makes one call per PQ signature. bob approves the escrow once; after that each `open` is one call. |

**PQ checks for a whole channel** (each is about 2 Hedera transactions on the step verifier):
1. bob's `open` (his account's `execute`),
2. bob's newest voucher (ERC-1271),
3. alice's `close` (her account's `execute`).
The 1,500 calls in between cost no gas.

## 5. Tests

| Suite | Count | Proves |
|---|---|---|
| `unit/ChannelEscrowTest` | 37 | constructor wiring, USDC link, zero/fee checks; `open` locks the deposit, refuses unlisted, delisted, wrong payee, zero, bad duration, no approval; `close` splits payment / fee / refund, newest voucher wins, capped at the deposit, zero voucher refunds all, fee from `open`, **only the payee**, wrong signer, raised amount, voucher from another channel or another escrow, after expiry, last second, once only, unknown channel, debt survives delisting; `timeout` after expiry only, once, not after close, anyone may call; admin rules and two-step ownership; the digest is exactly EIP-712 |
| `fuzz/ChannelEscrowFuzzTest` | 4 | for any deposit, voucher and fee, every unit goes to exactly one of payee, treasury, buyer; no other key signs; a signed amount can't be changed; expiry is a sharp line |
| `fuzz/ChannelEscrowInvariantTest` | 4 invariants, 12,800 calls, 0 reverts | the escrow holds exactly the open deposits; no USDC is created or lost; payees got exactly the settled totals minus fees, fees ≤ 5%; each channel ends once |
| `integration/ChannelPaymentTest` | 5 | **two `AgentAccount`s**: bob approves, opens, signs; alice settles, all through PQ-signed `execute`s. The relayer can't settle for alice; alice can't claim more than bob signed; an `execute` signature isn't a voucher; bob gets everything back if alice never settles |
| `integration/ChannelVoucherNobleTest` | 5 | a **real SLH-DSA voucher** from our JS code is checked in steps by the real verifier and settles through ERC-1271; the JS digest equals the contract's; unchecked or raised vouchers are refused |

Coverage of `ChannelEscrow.sol`: **100% lines, statements, branches and functions.** The deep profile (10,000 fuzz runs,
100,000 invariant calls) passes. Full suite: 200 passed, 1 skipped (Hedera fork).

If `setUp` in `ChannelVoucherNobleTest` changes, the escrow's address changes. The test prints the command to sign a
new voucher (`node src/channel/writeVoucherFixture.ts <escrow>`).

## 6. Deploy (you)

Hedera estimates **2,182,249 gas**. The owner and the treasury are your deployer (it holds USDC since checkpoint 10).
The fee is 1%.

```bash
cd contract
make deploy-escrow
```

Paste me the output. I'll record the address in `documents/deployments.md` and the Makefile (`ESCROW`).

## 7. Verified at the stop

- [x] One deposit, many payments: only the newest running total is settled (unit, fuzz, integration).
- [x] Only listed services, paid to the listed account.
- [x] A real post-quantum voucher settles on-chain; a raised or unchecked one doesn't.
- [x] The buyer always gets back what wasn't spent: on close or by timeout.
- [x] Deployed on Hedera testnet: `0x4c109B711E59fa9ca08591873AC1469B0329DAd9` (`0.0.11737066`), 2,060,808 gas. Owner,
  treasury, fee (1%), USDC and directory read back correctly.

# Checkpoint 14c: ENS says how to pay

Goes with [build-plan.md](../build-plan.md) Checkpoint 14c.

**Goal.** Every Queue name declares, in the standard way, which asset it wants: **ENSIP-31 `payment-preference`
= USDC on Hedera testnet**. That's a line of the ENS bounty ("declare which assets and chains it prefers to be paid
in"), and it lets a buyer with no Queue code learn the coin and chain from the name alone.

## 1. Understand first

**The record.** A data record (bytes, not text), a list of ERC-7930 addresses: version, chain type (EVM), chain
296, and the token's address. USDC on Hedera has an EVM address (`0x…068cDa`), so it's an ordinary token entry:

```
0x0001 0000 02 0128 14 0000000000000000000000000000000000068cda
   v1  EVM   chain 296  20-byte address = USDC
```

**Who writes it.** QueueRegistrar gave each operator's owner wallet (your `sepolia-acc`) the `payment-preference`
grant on its resolver. So you add it to the existing names with one `multicall`, and the Namer writes it itself for
every name it registers from now on. bob's record key can't write it (checked: the simulation reverts).

**ENSIP-28 waits for checkpoint 22.** Its proof is stored under a key with the account in it,
`accounts[296][0x<account>]`. Nobody holds a grant for that key, and QueueRegistrar only writes records when it
registers a name. At the fresh deploy the Namer writes both the list and the proof during registration. The consent
is EIP-712 signed by the operator's PQ key and proved in steps on Hedera, so the AgentAccount's ERC-1271 says yes.

## 2. What was written

| File | What |
|---|---|
| `agents/src/namer/records.ts` | `paymentPreference()` and the setter; the Namer adds it to every operator and service; an ERC-7930 list parser |
| `agents/src/ens/ownerRecords.ts` | the owner's `multicall` for names that already exist |
| `agents/src/buyer/lookup.ts` | reads data records through the Universal Resolver; `prefersUsdc` |
| `agents/src/buyer/exact.ts` | prints the payment preference it found |
| `contract/Makefile` | `ens-records AGENT=…` |

**Tests:** `npm test`, **70 pass** at this checkpoint. The encoding is checked against our value and against ENSIP-31's own
three-entry example, and a malformed list is refused whole.

**Dry run (read-only, done):** your wallet's `multicall` for bob's two names simulates fine (~295k gas). The same call
from bob's record key reverts with `EACUnauthorizedAccountRoles`.

## 3. Your steps

From `contract/`:

```bash
make ens-records AGENT=bob
make ens-records AGENT=alice
make buy-exact            # step 1 should now print: ENSIP-31 payment preference: USDC on Hedera testnet ✓
```

## 4. Verified at the stop

- [x] Encoding matches ENSIP-31 / ERC-7930 (tests); only the owner can write it (simulation).
- [x] bob's names (Sepolia `0xe3afd097…`, 280,837 gas) and alice's three (`0x48887655…`, 406,216 gas) have
      `payment-preference`.
- [x] `buy-exact` reads it through the Universal Resolver: "USDC on Hedera testnet ✓".

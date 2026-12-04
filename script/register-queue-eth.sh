#!/usr/bin/env bash
# Registers queue.eth on the live Sepolia ENSv2 deployment (the one sepolia.app.ens.domains reads),
# NOT the frozen hackathon set Herit used.
#
# Addresses: github.com/ensdomains/contracts-v2/tree/main/contracts/deployments/sepolia
# (deployedAt 2026-06-29). Checked on 2026-12-04: all have code, queue is available,
# price is ~8 MockUSDC for one year, commitment must be 60s to 24h old.
#
# Usage:
#   ACCOUNT=sepolia-acc OWNER=0xYourAddress ./script/register-queue-eth.sh
#
# ACCOUNT is a Foundry keystore name (cast wallet list). OWNER must be that account's address.
# cast prompts for the keystore password once per transaction (4 times).
set -euo pipefail

RPC="${RPC:-${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}}"
REGISTRAR=0xa4449a0dd2b83007553d9b1d28b583a46a805a30
ETH_REGISTRY=0x67b728a792e789a8978b30cf1b3b641f19354b43
USDC=0xd3322b29a7bdee707d1684676f149bf41aa3422f   # MockUSDC, 6 decimals, open mint
LABEL=queue
DURATION=31536000                                  # 365 days
ZERO=0x0000000000000000000000000000000000000000
ZERO32=0x0000000000000000000000000000000000000000000000000000000000000000
SECRET_FILE="$(dirname "$0")/.queue-eth-secret"

: "${ACCOUNT:?set ACCOUNT to a Foundry keystore name}"
: "${OWNER:?set OWNER to the address of that account}"

echo "== preflight"
avail=$(cast call $REGISTRAR "isAvailable(string)(bool)" $LABEL --rpc-url $RPC)
echo "available: $avail"
[ "$avail" = "true" ] || { echo "queue.eth is not available. Stopping."; exit 1; }
price_out=$(cast call $REGISTRAR "getRegisterPrice(string,uint64,address)(uint256,uint256)" \
  $LABEL $DURATION $USDC --rpc-url $RPC)
base=$(echo "$price_out" | sed -n 1p | awk '{print $1}')
premium=$(echo "$price_out" | sed -n 2p | awk '{print $1}')
price=$((base + premium))
echo "price (MockUSDC, 6dp): $price"
echo "owner ETH balance: $(cast balance $OWNER --ether --rpc-url $RPC)"

# The secret is kept on disk so a failed register step can be re-run with the same commitment.
if [ ! -f "$SECRET_FILE" ]; then
  echo "0x$(openssl rand -hex 32)" > "$SECRET_FILE"
fi
SECRET=$(cat "$SECRET_FILE")

COMMITMENT=$(cast call $REGISTRAR \
  "makeCommitment(string,address,bytes32,address,address,uint64,bytes32)(bytes32)" \
  $LABEL $OWNER $SECRET $ZERO $ZERO $DURATION $ZERO32 --rpc-url $RPC)
committed_at=$(cast call $REGISTRAR "commitmentAt(bytes32)(uint64)" $COMMITMENT --rpc-url $RPC | awk '{print $1}')

if [ "$committed_at" = "0" ]; then
  echo "== mint + approve MockUSDC"
  amount=$((price + 1000000))   # 1 USDC headroom
  cast send $USDC "mint(address,uint256)" $OWNER $amount --account "$ACCOUNT" --from $OWNER --rpc-url $RPC
  cast send $USDC "approve(address,uint256)" $REGISTRAR $amount --account "$ACCOUNT" --from $OWNER --rpc-url $RPC

  echo "== commit"
  cast send $REGISTRAR "commit(bytes32)" $COMMITMENT --account "$ACCOUNT" --from $OWNER --rpc-url $RPC
  echo "waiting 70s for the commitment to mature..."
  sleep 70
else
  echo "commitment already on chain (at $committed_at), skipping to register"
fi

echo "== register"
# subregistry and resolver left empty; set them later when Queue's registry/resolver exist.
cast send $REGISTRAR \
  "register(string,address,bytes32,address,address,uint64,address,bytes32)" \
  $LABEL $OWNER $SECRET $ZERO $ZERO $DURATION $USDC $ZERO32 \
  --account "$ACCOUNT" --from $OWNER --rpc-url $RPC

echo "== verify"
echo "still available (want false): $(cast call $REGISTRAR "isAvailable(string)(bool)" $LABEL --rpc-url $RPC)"
echo "state (status 2 = REGISTERED, expiry, owner, tokenId, resource):"
cast call $ETH_REGISTRY "getState(uint256)((uint8,uint64,address,uint256,uint256))" \
  $(cast keccak $LABEL) --rpc-url $RPC
rm -f "$SECRET_FILE"
echo "done. Check https://sepolia.app.ens.domains/queue.eth"

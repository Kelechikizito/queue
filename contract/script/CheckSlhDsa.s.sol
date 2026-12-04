// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";

import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {Vector, Vectors} from "test/crypto/Vectors.sol";

/// @title CheckSlhDsa
/// @notice Verifies test vector 0 on Hedera in two real transactions: `start` with 3 layers, then
///         `resume` with the other 4. Checkpoint 2b of `documents/build-plan.md`.
/// @dev Measured locally: step 1 is 1,870 SHA-256 blocks, step 2 is 2,246, both about half of
///      Hedera's ~4,000 cap. `TAMPER=true` flips one byte in the last layer, which must end `Rejected`.
///
///        VERIFIER=0x... forge script script/CheckSlhDsa.s.sol --rpc-url hedera_testnet \
///          --account queue-hedera --sender 0x... --with-gas-price 1830gwei \
///          --gas-estimate-multiplier 200 --broadcast --slow
contract CheckSlhDsa is Script {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant HEAD = 2_928;
    uint256 internal constant LAYER = 704;
    uint8 internal constant FIRST_LAYERS = 3;
    uint8 internal constant REST_LAYERS = 4;
    uint256 internal constant TAMPERED_BYTE = 7_800;

    function run() external {
        SlhDsaStepVerifier verifier = SlhDsaStepVerifier(vm.envAddress("VERIFIER"));
        Vector memory v = Vectors.get(0);
        bytes memory sig = bytes.concat(v.sig);
        if (vm.envOr("TAMPER", false)) {
            sig[TAMPERED_BYTE] ^= 0x01;
        }

        uint256 cut = HEAD + uint256(FIRST_LAYERS) * LAYER;
        bytes memory head = _slice(sig, 0, cut);
        bytes memory rest = _slice(sig, cut, sig.length - cut);

        vm.startBroadcast();
        (bytes32 jobId, SlhDsaStepVerifier.Status first) = verifier.start(v.pk, v.message, v.ctx, head, FIRST_LAYERS);
        SlhDsaStepVerifier.Status last = verifier.resume(jobId, v.pk, rest, REST_LAYERS);
        vm.stopBroadcast();

        console.log("job id:");
        console.logBytes32(jobId);
        console.log("after step 1 (0 = in progress):", uint8(first));
        console.log("after step 2 (1 = verified, 2 = rejected):", uint8(last));
    }

    function _slice(bytes memory data, uint256 from, uint256 length) internal pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; ++i) {
            out[i] = data[from + i];
        }
    }
}

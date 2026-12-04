// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";

import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";

/// @title DeploySlhDsa
/// @notice Deploys the step-by-step SLH-DSA verifier. Checkpoint 2b of `documents/build-plan.md`.
///
///        forge script script/DeploySlhDsa.s.sol --rpc-url hedera_testnet \
///          --account queue-hedera --sender 0x... --with-gas-price 1830gwei \
///          --gas-estimate-multiplier 200 --broadcast --slow
contract DeploySlhDsa is Script {
    function run() external returns (SlhDsaStepVerifier verifier) {
        vm.startBroadcast();
        verifier = new SlhDsaStepVerifier();
        vm.stopBroadcast();

        console.log("SlhDsaStepVerifier:", address(verifier));
    }
}

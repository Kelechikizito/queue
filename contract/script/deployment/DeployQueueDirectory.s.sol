// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";

import {QueueDirectory} from "src/QueueDirectory.sol";

/// @notice Deploys `QueueDirectory` on Hedera testnet. The broadcaster becomes its owner; `NAMER` its metadata
///         authority. Run through `make deploy-directory`.
/// @dev No Hedera token service call here, so `forge script` can dry-run it (unlike `AgentFactory`).
contract DeployQueueDirectory is Script {
    function run() external returns (QueueDirectory directory) {
        address namer = vm.envAddress("NAMER");

        vm.startBroadcast();
        directory = new QueueDirectory(msg.sender, namer);
        vm.stopBroadcast();

        console2.log("QueueDirectory ", address(directory));
        console2.log("owner          ", directory.owner());
        console2.log("authority      ", directory.tokenMetadataAuthority());
    }
}

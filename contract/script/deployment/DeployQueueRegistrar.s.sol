// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";

import {IPermissionedRegistry} from "@ensdomains/contracts-v2/registry/interfaces/IPermissionedRegistry.sol";
import {IRegistry} from "@ensdomains/contracts-v2/registry/interfaces/IRegistry.sol";
import {IVerifiableFactory} from "@ensdomains/verifiable-factory/IVerifiableFactory.sol";

import {QueueRegistrar} from "src/QueueRegistrar.sol";

/// @notice Deploys `QueueRegistrar` on Sepolia and points `queue.eth`'s subregistry at its registry.
/// @dev Run as `queue.eth`'s owner (the `sepolia-acc` keystore), who also becomes the registrar's owner:
///      NAMER=0x… forge script script/deployment/DeployQueueRegistrar.s.sol --rpc-url sepolia --account sepolia-acc \
///        --sender 0xDBC29E79b2B3b62C015AB598D0bb86681313d90F --broadcast
/// @dev Addresses: contracts-v2 07e55a05 `deployments/sepolia`, the set the Universal Resolver reads.
contract DeployQueueRegistrar is Script {
    IPermissionedRegistry internal constant ETH_REGISTRY =
        IPermissionedRegistry(0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4);
    IVerifiableFactory internal constant FACTORY = IVerifiableFactory(0xDa70306C98E97eCe36F997a21368e53298572991);
    address internal constant USER_REGISTRY_IMPL = 0x9BD8a88719068D09ecee662f36C0E3856708366a;
    address internal constant RESOLVER_IMPL = 0x115eb53F0c60696633855F90b138178Fb40b2b2C;

    function run() external returns (QueueRegistrar registrar) {
        address namer = vm.envAddress("NAMER");
        uint256 queueId = uint256(keccak256("queue"));
        require(ETH_REGISTRY.getOwner(queueId) == msg.sender, "run this as queue.eth's owner");

        vm.startBroadcast();
        registrar = new QueueRegistrar(msg.sender, namer, ETH_REGISTRY, FACTORY, USER_REGISTRY_IMPL, RESOLVER_IMPL);
        ETH_REGISTRY.setSubregistry(queueId, IRegistry(address(registrar.I_QUEUE_REGISTRY())));
        vm.stopBroadcast();

        console2.log("QueueRegistrar      ", address(registrar));
        console2.log("queue.eth registry  ", address(registrar.I_QUEUE_REGISTRY()));
        console2.log("subregistry now     ", address(ETH_REGISTRY.getSubregistry("queue")));
    }
}

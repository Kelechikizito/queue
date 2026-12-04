// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {IPermissionedRegistry} from "@ensdomains/contracts-v2/registry/interfaces/IPermissionedRegistry.sol";
import {IRegistry} from "@ensdomains/contracts-v2/registry/interfaces/IRegistry.sol";
import {IPermissionedResolver} from "@ensdomains/contracts-v2/resolver/interfaces/IPermissionedResolver.sol";
import {IVerifiableFactory} from "@ensdomains/verifiable-factory/IVerifiableFactory.sol";
import {IUniversalResolver} from "@ens/contracts/universalResolver/IUniversalResolver.sol";
import {NameCoder} from "@ens/contracts/utils/NameCoder.sol";

import {QueueRegistrar} from "src/QueueRegistrar.sol";

/// @dev The live Sepolia ENSv2 set that the Universal Resolver reads (contracts-v2 07e55a05), forked after
///      `queue.eth` was registered there. Real contracts, not stubs: Herit's stub resolver accepted calls the
///      real one rejects.
abstract contract EnsSepolia is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev The block after `queue.eth`'s registration, tx 0xb1bae5ac…94b5 in block 12271923.
    uint256 internal constant FORK_BLOCK = 12_271_943;

    IPermissionedRegistry internal constant ETH_REGISTRY =
        IPermissionedRegistry(0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4);
    IVerifiableFactory internal constant FACTORY = IVerifiableFactory(0xDa70306C98E97eCe36F997a21368e53298572991);
    address internal constant USER_REGISTRY_IMPL = 0x9BD8a88719068D09ecee662f36C0E3856708366a;
    address internal constant RESOLVER_IMPL = 0x115eb53F0c60696633855F90b138178Fb40b2b2C;
    IUniversalResolver internal constant UNIVERSAL_RESOLVER =
        IUniversalResolver(0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe);

    /// @dev Owns `queue.eth` (the `sepolia-acc` keystore).
    address internal constant QUEUE_OWNER = 0xDBC29E79b2B3b62C015AB598D0bb86681313d90F;

    QueueRegistrar internal registrar;
    address internal namer = makeAddr("namer");

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev Forks Sepolia, deploys the registrar and points `queue.eth` at it, as the checkpoint 9 script will.
    ///      Skips when `SEPOLIA_RPC_URL` isn't set.
    function _forkAndDeploy() internal {
        string memory rpc = vm.envOr("SEPOLIA_RPC_URL", string(""));
        vm.skip(bytes(rpc).length == 0);
        vm.createSelectFork(rpc, FORK_BLOCK);

        registrar = new QueueRegistrar(QUEUE_OWNER, namer, ETH_REGISTRY, FACTORY, USER_REGISTRY_IMPL, RESOLVER_IMPL);
        // Read first: a call inside the arguments would use up the prank.
        IRegistry queueRegistry = IRegistry(address(registrar.I_QUEUE_REGISTRY()));
        vm.prank(QUEUE_OWNER);
        ETH_REGISTRY.setSubregistry(uint256(keccak256("queue")), queueRegistry);
    }

    function _dns(string memory name) internal pure returns (bytes memory) {
        return NameCoder.encode(name);
    }

    function _setText(string memory key, string memory value, string memory name) internal pure returns (bytes memory) {
        return abi.encodeWithSignature("setText(bytes,string,string)", NameCoder.encode(name), key, value);
    }

    /// @dev Reads a text record the way viem and wallets do: through the Universal Resolver.
    function _resolveText(string memory name, string memory key) internal view returns (string memory) {
        bytes memory call =
            abi.encodeWithSignature("text(bytes32,string)", NameCoder.namehash(NameCoder.encode(name), 0), key);
        (bytes memory result,) = UNIVERSAL_RESOLVER.resolve(NameCoder.encode(name), call);
        return abi.decode(result, (string));
    }
}

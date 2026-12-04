// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IEnhancedAccessControl} from "@ensdomains/contracts-v2/access-control/interfaces/IEnhancedAccessControl.sol";
import {IPermissionedResolver} from "@ensdomains/contracts-v2/resolver/interfaces/IPermissionedResolver.sol";

import {EnsSepolia} from "test/utils/EnsSepolia.sol";

/// @dev On a Sepolia fork, so runs are few: each one calls the real ENS contracts over RPC (cached after the first).
contract QueueRegistrarFuzzTest is EnsSepolia {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal wallet = makeAddr("queue-wallet");
    address internal recordKey = makeAddr("queue-recordKey");
    IPermissionedResolver internal resolver;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        _forkAndDeploy();
        vm.prank(namer);
        (, resolver) = registrar.registerOperator("alice", wallet, recordKey, new bytes[](0));
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    /// forge-config: default.fuzz.runs = 64
    function testFuzzRecordKeyWritesOnlyItsThreeKeys(string calldata key) public {
        // ARRANGE
        bytes32 k = keccak256(bytes(key));
        vm.assume(
            k != keccak256("queue.price") && k != keccak256("agent-context") && k != keccak256("agent-endpoint[x402]")
        );

        // ACT / ASSERT
        vm.expectPartialRevert(IEnhancedAccessControl.EACUnauthorizedAccountRoles.selector);
        vm.prank(recordKey);
        resolver.setText(_dns("alice.queue.eth"), key, "x");
    }

    /// forge-config: default.fuzz.runs = 64
    function testFuzzStrangersWriteNothing(address caller, string calldata key, uint256 coinType) public {
        // ARRANGE
        vm.assume(caller != wallet && caller != recordKey && caller != namer && caller != address(registrar));

        // ACT / ASSERT
        vm.startPrank(caller);
        vm.expectPartialRevert(IEnhancedAccessControl.EACUnauthorizedAccountRoles.selector);
        resolver.setText(_dns("alice.queue.eth"), key, "x");
        vm.expectPartialRevert(IEnhancedAccessControl.EACUnauthorizedAccountRoles.selector);
        resolver.setData(_dns("alice.queue.eth"), key, hex"01");
        vm.expectPartialRevert(IEnhancedAccessControl.EACUnauthorizedAccountRoles.selector);
        resolver.setAddress(_dns("alice.queue.eth"), coinType, abi.encodePacked(caller));
        vm.stopPrank();
    }

    /// forge-config: default.fuzz.runs = 32
    function testFuzzAnyOperatorLabelRegistersAndResolves(uint32 seed, string calldata price) public {
        // ARRANGE
        string memory label = string.concat("op", vm.toString(seed));
        address key = makeAddr(label);

        // ACT
        vm.prank(namer);
        (, IPermissionedResolver own) = registrar.registerOperator(label, wallet, key, new bytes[](0));
        string memory name = string.concat(label, ".queue.eth");
        vm.prank(key);
        own.setText(_dns(name), "queue.price", price);

        // ASSERT
        assertEq(_resolveText(name, "queue.price"), price, "price does not resolve");
        assertTrue(address(own) != address(resolver), "shares alice's resolver");
    }
}

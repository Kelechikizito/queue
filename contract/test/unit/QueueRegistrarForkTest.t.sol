// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IEnhancedAccessControl} from "@ensdomains/contracts-v2/access-control/interfaces/IEnhancedAccessControl.sol";
import {IPermissionedRegistry} from "@ensdomains/contracts-v2/registry/interfaces/IPermissionedRegistry.sol";
import {IRegistry} from "@ensdomains/contracts-v2/registry/interfaces/IRegistry.sol";
import {IPermissionedResolver} from "@ensdomains/contracts-v2/resolver/interfaces/IPermissionedResolver.sol";

import {QueueRegistrar} from "src/QueueRegistrar.sol";
import {EnsSepolia} from "test/utils/EnsSepolia.sol";

/// @dev Every test runs on a Sepolia fork against the real ENSv2 contracts. Skipped without `SEPOLIA_RPC_URL`.
contract QueueRegistrarForkTest is EnsSepolia {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant ALICE_NAME = "alice.queue.eth";
    string internal constant LLAMA_NAME = "llama-70b.alice.queue.eth";
    string internal constant BOB_NAME = "bob.queue.eth";

    address internal aliceWallet = makeAddr("queue-aliceWallet");
    address internal aliceKey = makeAddr("queue-aliceRecordKey");
    address internal bobWallet = makeAddr("queue-bobWallet");
    address internal bobKey = makeAddr("queue-bobRecordKey");
    address internal stranger = makeAddr("queue-stranger");

    IPermissionedResolver internal aliceResolver;
    IPermissionedResolver internal bobResolver;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        _forkAndDeploy();

        bytes[] memory records = new bytes[](1);
        records[0] = _setText(
            "agent-registration[0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e][271]", "1", ALICE_NAME
        );
        vm.startPrank(namer);
        (, aliceResolver) = registrar.registerOperator("alice", aliceWallet, aliceKey, records);
        (, bobResolver) = registrar.registerOperator("bob", bobWallet, bobKey, new bytes[](0));
        records[0] = _setText("queue.price", "0.002 USDC / 1k tokens", LLAMA_NAME);
        registrar.registerService("alice", "llama-70b", records);
        vm.stopPrank();
    }

    /*//////////////////////////////////////////////////////////////
                           REGISTER OPERATOR
    //////////////////////////////////////////////////////////////*/

    function testOperatorNameIsOwnedByTheWallet() public view {
        // ARRANGE
        IPermissionedRegistry queueRegistry = registrar.I_QUEUE_REGISTRY();
        QueueRegistrar.Operator memory alice = registrar.operatorOf("alice");

        // ACT / ASSERT
        assertEq(queueRegistry.getOwner(uint256(keccak256("alice"))), aliceWallet, "alice.queue.eth owner");
        assertEq(address(queueRegistry.getSubregistry("alice")), address(alice.registry), "subregistry");
        assertEq(queueRegistry.getResolver("alice"), address(alice.resolver), "resolver");
        assertEq(
            queueRegistry.getExpiry(uint256(keccak256("alice"))),
            ETH_REGISTRY.getExpiry(uint256(keccak256("queue"))),
            "subname must expire with queue.eth"
        );
        assertTrue(address(aliceResolver) != address(bobResolver), "operators share a resolver");
    }

    function testFirstRecordsResolveThroughTheUniversalResolver() public view {
        // ACT / ASSERT
        assertEq(
            _resolveText(
                ALICE_NAME, "agent-registration[0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e][271]"
            ),
            "1",
            "ENSIP-25 record"
        );
        assertEq(_resolveText(LLAMA_NAME, "queue.price"), "0.002 USDC / 1k tokens", "service price");
    }

    function testOnlyTheNamerCanRegister() public {
        // ACT / ASSERT
        vm.startPrank(stranger);
        vm.expectRevert(QueueRegistrar.QueueRegistrar__NotNamer.selector);
        registrar.registerOperator("carol", stranger, stranger, new bytes[](0));
        vm.expectRevert(QueueRegistrar.QueueRegistrar__NotNamer.selector);
        registrar.registerService("alice", "fake", new bytes[](0));
        vm.expectRevert(QueueRegistrar.QueueRegistrar__NotNamer.selector);
        registrar.pruneService("alice", "llama-70b");
        vm.stopPrank();
    }

    function testCannotRegisterAnOperatorTwice() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(QueueRegistrar.QueueRegistrar__OperatorExists.selector, "alice"));
        vm.prank(namer);
        registrar.registerOperator("alice", stranger, stranger, new bytes[](0));
    }

    function testRegisterRejectsZeroAddresses() public {
        // ACT / ASSERT
        vm.startPrank(namer);
        vm.expectRevert(QueueRegistrar.QueueRegistrar__ZeroAddress.selector);
        registrar.registerOperator("carol", address(0), stranger, new bytes[](0));
        vm.expectRevert(QueueRegistrar.QueueRegistrar__ZeroAddress.selector);
        registrar.registerOperator("carol", stranger, address(0), new bytes[](0));
        vm.stopPrank();
    }

    function testFirstRecordsCannotGrantRoles() public {
        // ARRANGE: a "record" that would hand the stranger alice's prices
        bytes[] memory records = new bytes[](1);
        records[0] =
            abi.encodeCall(IPermissionedResolver.grantSetterRoles, (_setText("queue.price", "", ALICE_NAME), stranger));

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                QueueRegistrar.QueueRegistrar__NotARecordSetter.selector,
                IPermissionedResolver.grantSetterRoles.selector
            )
        );
        vm.prank(namer);
        registrar.registerService("alice", "qwen", records);
    }

    function testServiceOfAnUnknownOperatorReverts() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(QueueRegistrar.QueueRegistrar__UnknownOperator.selector, "carol"));
        vm.prank(namer);
        registrar.registerService("carol", "llama", new bytes[](0));
    }

    function testCannotRegisterOnceQueueEthLapses() public {
        // ARRANGE
        vm.warp(ETH_REGISTRY.getExpiry(uint256(keccak256("queue"))));

        // ACT / ASSERT
        vm.expectRevert(QueueRegistrar.QueueRegistrar__ParentExpired.selector);
        vm.prank(namer);
        registrar.registerOperator("carol", stranger, stranger, new bytes[](0));
    }

    /*//////////////////////////////////////////////////////////////
                    ENHANCED ACCESS CONTROL: RECORD KEY
    //////////////////////////////////////////////////////////////*/

    function testRecordKeyRepricesTheService() public {
        // ACT
        vm.prank(aliceKey);
        aliceResolver.setText(_dns(LLAMA_NAME), "queue.price", "0.003 USDC / 1k tokens");

        // ASSERT
        assertEq(_resolveText(LLAMA_NAME, "queue.price"), "0.003 USDC / 1k tokens", "price not updated");
    }

    function testRecordKeySetsContextAndX402Endpoint() public {
        // ACT
        vm.startPrank(aliceKey);
        aliceResolver.setText(_dns(LLAMA_NAME), "agent-context", "Llama 3.3 70B");
        aliceResolver.setText(_dns(LLAMA_NAME), "agent-endpoint[x402]", "https://alice.example/x402");
        vm.stopPrank();

        // ASSERT
        assertEq(_resolveText(LLAMA_NAME, "agent-context"), "Llama 3.3 70B", "context");
        assertEq(_resolveText(LLAMA_NAME, "agent-endpoint[x402]"), "https://alice.example/x402", "x402");
    }

    function testRecordKeyCannotRedirectPayments() public {
        // ACT / ASSERT
        vm.startPrank(aliceKey);
        _expectUnauthorized();
        aliceResolver.setAddress(_dns(ALICE_NAME), 2147483944, abi.encodePacked(aliceKey));
        _expectUnauthorized();
        aliceResolver.setData(_dns(ALICE_NAME), "payment-preference", hex"01");
        _expectUnauthorized();
        aliceResolver.setText(_dns(ALICE_NAME), "queue.pq-pubkey", "0xbad");
        _expectUnauthorized();
        aliceResolver.setText(_dns(ALICE_NAME), "queue.reputation", "100");
        vm.stopPrank();
    }

    function testAliceCannotChangeBobsPrices() public {
        // ACT / ASSERT
        _expectUnauthorized();
        vm.prank(aliceKey);
        bobResolver.setText(_dns(BOB_NAME), "queue.price", "free");
        _expectUnauthorized();
        vm.prank(aliceWallet);
        bobResolver.setText(_dns(BOB_NAME), "queue.price", "free");
    }

    /*//////////////////////////////////////////////////////////////
                 ENHANCED ACCESS CONTROL: WALLET AND NAMER
    //////////////////////////////////////////////////////////////*/

    function testWalletSetsItsAddressesAndPaymentPreference() public {
        // ACT
        vm.startPrank(aliceWallet);
        aliceResolver.setAddress(_dns(ALICE_NAME), 2147483944, abi.encodePacked(address(0xACC)));
        aliceResolver.setData(_dns(ALICE_NAME), "payment-preference", hex"0001000002012800");
        aliceResolver.setText(_dns(ALICE_NAME), "alias", "Alice's models");
        vm.stopPrank();

        // ASSERT
        assertEq(_resolveText(ALICE_NAME, "alias"), "Alice's models", "alias");
    }

    function testOnlyTheNamerWritesReputation() public {
        // ACT
        vm.prank(namer);
        aliceResolver.setText(_dns(LLAMA_NAME), "queue.reputation", "98");

        // ASSERT
        assertEq(_resolveText(LLAMA_NAME, "queue.reputation"), "98", "reputation");
        _expectUnauthorized();
        vm.prank(aliceWallet);
        aliceResolver.setText(_dns(LLAMA_NAME), "queue.reputation", "100");
    }

    function testNamerCannotTouchPricesOrAddresses() public {
        // ACT / ASSERT
        vm.startPrank(namer);
        _expectUnauthorized();
        aliceResolver.setText(_dns(LLAMA_NAME), "queue.price", "0");
        _expectUnauthorized();
        aliceResolver.setAddress(_dns(ALICE_NAME), 2147483944, abi.encodePacked(namer));
        vm.stopPrank();
    }

    function testWalletCannotMoveItsNameOffQueue() public {
        // ARRANGE
        IPermissionedRegistry queueRegistry = registrar.I_QUEUE_REGISTRY();
        uint256 alice = uint256(keccak256("alice"));

        // ACT / ASSERT
        vm.startPrank(aliceWallet);
        vm.expectRevert();
        queueRegistry.setResolver(alice, stranger);
        vm.expectRevert();
        queueRegistry.setSubregistry(alice, IRegistry(stranger));
        vm.stopPrank();
    }

    function testNobodyElseCanGrantRoles() public {
        // ACT / ASSERT
        bytes memory setter = _setText("queue.price", "", ALICE_NAME);
        vm.expectRevert();
        vm.prank(aliceWallet);
        aliceResolver.grantSetterRoles(setter, stranger);
    }

    /*//////////////////////////////////////////////////////////////
                                 PRUNE
    //////////////////////////////////////////////////////////////*/

    function testPrunedServiceStopsResolving() public {
        // ACT
        vm.prank(namer);
        registrar.pruneService("alice", "llama-70b");

        // ASSERT: gone from alice's registry, and nothing left to answer with
        QueueRegistrar.Operator memory alice = registrar.operatorOf("alice");
        assertEq(alice.registry.getOwner(uint256(keccak256("llama-70b"))), address(0), "still registered");
        assertEq(_resolveText(LLAMA_NAME, "queue.price"), "", "pruned service still has a price");
        assertEq(
            _resolveText(
                ALICE_NAME, "agent-registration[0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e][271]"
            ),
            "1",
            "pruning a service touched its operator"
        );
    }

    function testRelistedServiceStartsWithNoRecords() public {
        // ARRANGE
        vm.startPrank(namer);
        registrar.pruneService("alice", "llama-70b");

        // ACT
        registrar.registerService("alice", "llama-70b", new bytes[](0));
        vm.stopPrank();

        // ASSERT
        assertEq(_resolveText(LLAMA_NAME, "queue.price"), "", "old price came back");
    }

    /*//////////////////////////////////////////////////////////////
                                 NAMER
    //////////////////////////////////////////////////////////////*/

    function testOwnerReplacesTheNamer() public {
        // ARRANGE
        address newNamer = makeAddr("newNamer");

        // ACT
        vm.prank(QUEUE_OWNER);
        registrar.setNamer(newNamer);

        // ASSERT
        assertEq(registrar.getNamer(), newNamer, "namer");
        vm.expectRevert(QueueRegistrar.QueueRegistrar__NotNamer.selector);
        vm.prank(namer);
        registrar.registerService("alice", "qwen", new bytes[](0));
    }

    function testOnlyTheOwnerReplacesTheNamer() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, namer));
        vm.prank(namer);
        registrar.setNamer(stranger);
    }

    function testConstructorRejectsZeroAddresses() public {
        // ACT / ASSERT
        vm.expectRevert(QueueRegistrar.QueueRegistrar__ZeroAddress.selector);
        new QueueRegistrar(QUEUE_OWNER, address(0), ETH_REGISTRY, FACTORY, USER_REGISTRY_IMPL, RESOLVER_IMPL);
        vm.expectRevert(QueueRegistrar.QueueRegistrar__ZeroAddress.selector);
        new QueueRegistrar(QUEUE_OWNER, namer, ETH_REGISTRY, FACTORY, USER_REGISTRY_IMPL, address(0));
    }

    function testSetNamerRejectsZero() public {
        // ACT / ASSERT
        vm.prank(QUEUE_OWNER);
        vm.expectRevert(QueueRegistrar.QueueRegistrar__ZeroAddress.selector);
        registrar.setNamer(address(0));
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev The resolver names the missing role and resource; the test only needs "not allowed".
    function _expectUnauthorized() internal {
        vm.expectPartialRevert(IEnhancedAccessControl.EACUnauthorizedAccountRoles.selector);
    }
}

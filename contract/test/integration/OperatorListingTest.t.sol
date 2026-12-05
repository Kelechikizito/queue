// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {Policies} from "test/utils/Policies.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev What the Namer does on Hedera (checkpoint 10), with the real contracts: read `OperatorCreated`, list the
///      operator's service in the directory. The account then holds two agent tokens, its ERC-8004 entry and its
///      ERC-721T listing, and neither can be moved away, even by the account's own signed call.
contract OperatorListingTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";
    string internal constant SERVICE = "llama-70b.alice.queue.eth";

    AgentFactory internal factory;
    QueueDirectory internal directory;
    MockIdentityRegistry internal registry;
    MockStepVerifier internal verifier;
    MockUsdc internal usdc;

    address internal alice = makeAddr("alice");
    address internal namer = makeAddr("namer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        verifier = new MockStepVerifier();
        registry = new MockIdentityRegistry();
        usdc = new MockUsdc();
        factory = new AgentFactory(
            SlhDsaStepVerifier(address(verifier)),
            IIdentityRegistry(address(registry)),
            address(usdc),
            makeAddr("escrow"),
            1e6,
            address(this)
        );
        directory = new QueueDirectory(makeAddr("owner"), namer);

        usdc.mint(alice, 5e6);
        address bonds = address(factory.I_BOND_MANAGER());
        vm.prank(alice);
        usdc.approve(bonds, 5e6);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testNamerListsTheAccountFromOperatorCreated() public {
        // ARRANGE: alice signs up; the Namer reads the event
        vm.recordLogs();
        vm.prank(alice);
        factory.create(PK, "https://queue.example/agents/alice.json", 5e6, Policies.unlimited(), Policies.noGuardian());
        (address account, uint256 agentId) = _operatorCreated(vm.getRecordedLogs());

        // ACT: the Namer lists her service, paid to that account
        vm.prank(namer);
        uint256 tokenId = directory.list(SERVICE, account, "Llama 3.3 70B", "https://alice.example/x402");

        // ASSERT: one account, two agent registries, both pointing at it
        bytes32 node = vm.ensNamehash(SERVICE);
        (uint256 listedId, address payee) = directory.serviceOf(node);
        assertEq(listedId, tokenId, "service not listed under its name");
        assertEq(payee, account, "payee is not the operator's account");
        assertEq(directory.ownerOf(tokenId), account, "listing not held by the account");
        assertEq(registry.ownerOf(agentId), account, "ERC-8004 entry not held by the account");
        assertEq(
            directory.metadata(tokenId, directory.KEY_HEDERA()), abi.encodePacked(account), "hedera address record"
        );
    }

    function testAccountCannotMoveItsListingEvenWithASignedCall() public {
        // ARRANGE
        vm.prank(alice);
        AgentAccount account = factory.create(PK, "", 5e6, Policies.unlimited(), Policies.noGuardian());
        vm.prank(namer);
        uint256 tokenId = directory.list(SERVICE, address(account), "", "");
        bytes memory data =
            abi.encodeWithSignature("transferFrom(address,address,uint256)", address(account), alice, tokenId);
        verifier.markVerified(
            PK, account.CTX_EXECUTE(), abi.encodePacked(account.messageOf(0, address(directory), 0, data))
        );

        // ACT: the policy doesn't know the directory, so the call is held, not run
        account.execute(address(directory), 0, data, 0);

        // ASSERT
        assertTrue(account.isPending(0), "unknown call was not held");
        assertEq(directory.ownerOf(tokenId), address(account), "listing moved");

        // ...and if it ever ran, the directory itself refuses to move a listing
        vm.expectRevert(QueueDirectory.QueueDirectory__NotTransferable.selector);
        vm.prank(address(account));
        directory.transferFrom(address(account), alice, tokenId);
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _operatorCreated(Vm.Log[] memory logs) internal view returns (address account, uint256 agentId) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(factory) && logs[i].topics[0] == AgentFactory.OperatorCreated.selector) {
                return (address(uint160(uint256(logs[i].topics[2]))), uint256(logs[i].topics[3]));
            }
        }
        revert("no OperatorCreated");
    }
}

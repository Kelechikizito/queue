// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {BondManager} from "src/BondManager.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {Policies} from "test/utils/Policies.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";

contract AgentFactoryTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    int64 internal constant HTS_SUCCESS = 22;

    uint256 internal constant MIN_BOND = 10e6;
    uint256 internal constant BOND = 25e6;

    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";
    bytes internal constant OTHER_PK = hex"ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100";
    string internal constant URI = "https://queue.example/agents/alice.json";

    AgentFactory internal factory;
    BondManager internal bonds;
    MockStepVerifier internal verifier;
    MockIdentityRegistry internal registry;
    MockUsdc internal usdc;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        /// @dev Hedera's token service, answering SUCCESS to every association.
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(uint64(HTS_SUCCESS))));

        verifier = new MockStepVerifier();
        registry = new MockIdentityRegistry();
        usdc = new MockUsdc();
        factory = new AgentFactory(
            SlhDsaStepVerifier(address(verifier)),
            IIdentityRegistry(address(registry)),
            address(usdc),
            makeAddr("escrow"),
            MIN_BOND,
            address(this)
        );
        bonds = factory.I_BOND_MANAGER();

        usdc.mint(alice, 100e6);
        usdc.mint(bob, 100e6);
        vm.prank(alice);
        usdc.approve(address(bonds), type(uint256).max);
        vm.prank(bob);
        usdc.approve(address(bonds), type(uint256).max);
    }

    /*//////////////////////////////////////////////////////////////
                                 CREATE
    //////////////////////////////////////////////////////////////*/

    function testCreateDeploysAtThePredictedAddress() public {
        // ARRANGE
        address predicted = factory.accountOf(alice, PK, URI, Policies.unlimited(), Policies.noGuardian());

        // ACT
        vm.prank(alice);
        AgentAccount account = factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());

        // ASSERT
        assertEq(address(account), predicted, "account not at the predicted address");
        assertEq(account.publicKey(), PK, "account has the wrong key");
        assertEq(address(account.I_VERIFIER()), address(verifier), "account has the wrong verifier");
    }

    function testAccountRegistersItselfInErc8004() public {
        // ACT
        vm.prank(alice);
        AgentAccount account = factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());

        // ASSERT
        uint256 agentId = account.I_AGENT_ID();
        assertEq(registry.ownerOf(agentId), address(account), "account does not own its agent entry");
        assertEq(registry.getAgentWallet(agentId), address(account), "account is not the agentWallet");
        assertEq(registry.tokenURI(agentId), URI, "registration file not set");
        assertEq(address(account.I_IDENTITY_REGISTRY()), address(registry), "registry not recorded");
    }

    function testEachAccountGetsItsOwnAgentId() public {
        // ACT
        vm.prank(alice);
        AgentAccount first = factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());
        vm.prank(bob);
        AgentAccount second = factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());

        // ASSERT
        assertEq(first.I_AGENT_ID(), 0, "first id");
        assertEq(second.I_AGENT_ID(), 1, "second id");
        assertTrue(address(first) != address(second), "two operators got the same address");
    }

    function testCreateTakesTheBond() public {
        // ACT
        vm.prank(alice);
        AgentAccount account = factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());

        // ASSERT
        assertEq(bonds.bondOf(address(account)), BOND, "bond not recorded");
        assertEq(usdc.balanceOf(address(bonds)), BOND, "bond not held");
        assertEq(usdc.balanceOf(alice), 100e6 - BOND, "bond not taken from the operator");
    }

    function testCreateEmitsOperatorCreated() public {
        // ARRANGE
        address predicted = factory.accountOf(alice, PK, URI, Policies.unlimited(), Policies.noGuardian());

        // ACT / ASSERT
        vm.expectEmit(true, true, true, true, address(factory));
        emit AgentFactory.OperatorCreated(alice, predicted, 0, PK, BOND, URI);
        vm.prank(alice);
        factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());
    }

    function testCreateLinksUsdc() public {
        // ACT
        vm.prank(alice);
        AgentAccount account = factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());

        // ASSERT
        assertEq(MockHts(HTS).s_account(), address(account), "last association is not the new account");
        assertEq(MockHts(HTS).s_token(), address(usdc), "associated the wrong token");
    }

    function testBondBelowMinimumReverts() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(BondManager.BondManager__BondTooSmall.selector, MIN_BOND, MIN_BOND - 1));
        vm.prank(alice);
        factory.create(PK, URI, MIN_BOND - 1, Policies.unlimited(), Policies.noGuardian());
    }

    function testCreateWithoutApprovalReverts() public {
        // ARRANGE
        address carol = makeAddr("carol");
        usdc.mint(carol, BOND);

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(bonds), 0, BOND)
        );
        vm.prank(carol);
        factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());
    }

    function testSameOperatorAndKeyCannotCreateTwice() public {
        // ARRANGE
        vm.prank(alice);
        factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentFactory.AgentFactory__AlreadyCreated.selector,
                factory.accountOf(alice, PK, URI, Policies.unlimited(), Policies.noGuardian())
            )
        );
        vm.prank(alice);
        factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());
    }

    function testOperatorCanCreateASecondAgentWithAnotherKey() public {
        // ACT
        vm.startPrank(alice);
        AgentAccount first = factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());
        AgentAccount second = factory.create(OTHER_PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());
        vm.stopPrank();

        // ASSERT
        assertTrue(address(first) != address(second), "same address for two keys");
        assertEq(bonds.bondOf(address(second)), BOND, "second bond not recorded");
    }

    /*//////////////////////////////////////////////////////////////
                              BOND MANAGER
    //////////////////////////////////////////////////////////////*/

    function testFactoryOwnsItsBondManager() public view {
        // ACT / ASSERT
        assertEq(bonds.I_FACTORY(), address(factory), "bond manager not tied to the factory");
        assertEq(address(bonds.I_TOKEN()), address(usdc), "wrong bond token");
        assertEq(bonds.I_MIN_BOND(), MIN_BOND, "wrong minimum");
    }

    function testBondManagerRejectsZeroTokenOrEscrow() public {
        // ACT / ASSERT
        vm.expectRevert(BondManager.BondManager__ZeroAddress.selector);
        new BondManager(IERC20(address(0)), MIN_BOND, ChannelEscrow(makeAddr("escrow")), address(this));
        vm.expectRevert(BondManager.BondManager__ZeroAddress.selector);
        new BondManager(IERC20(address(usdc)), MIN_BOND, ChannelEscrow(address(0)), address(this));
    }

    function testOnlyFactoryCanPostBonds() public {
        // ACT / ASSERT
        vm.expectRevert(BondManager.BondManager__NotFactory.selector);
        vm.prank(alice);
        bonds.post(alice, alice, BOND);
    }

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    function testRejectsZeroAddresses() public {
        // ARRANGE
        SlhDsaStepVerifier v = SlhDsaStepVerifier(address(verifier));
        IIdentityRegistry r = IIdentityRegistry(address(registry));

        // ACT / ASSERT
        vm.expectRevert(AgentFactory.AgentFactory__ZeroAddress.selector);
        new AgentFactory(SlhDsaStepVerifier(address(0)), r, address(usdc), makeAddr("escrow"), MIN_BOND, address(this));
        vm.expectRevert(AgentFactory.AgentFactory__ZeroAddress.selector);
        new AgentFactory(v, IIdentityRegistry(address(0)), address(usdc), makeAddr("escrow"), MIN_BOND, address(this));
        vm.expectRevert(AgentFactory.AgentFactory__ZeroAddress.selector);
        new AgentFactory(v, r, address(0), makeAddr("escrow"), MIN_BOND, address(this));
        vm.expectRevert(AgentFactory.AgentFactory__ZeroAddress.selector);
        new AgentFactory(v, r, address(usdc), address(0), MIN_BOND, address(this));
    }
}

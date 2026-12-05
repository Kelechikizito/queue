// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {BondManager} from "src/BondManager.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {Policies} from "test/utils/Policies.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev For any operator, key, registration file and bond: the account lands where `accountOf` says, and the
///      bond is taken in full or refused.
contract AgentFactoryFuzzTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    uint256 internal constant MIN_BOND = 10e6;
    uint256 internal constant WALLET = 1_000_000e6;

    AgentFactory internal factory;
    BondManager internal bonds;
    MockIdentityRegistry internal registry;
    MockUsdc internal usdc;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        registry = new MockIdentityRegistry();
        usdc = new MockUsdc();
        factory = new AgentFactory(
            SlhDsaStepVerifier(address(new MockStepVerifier())),
            IIdentityRegistry(address(registry)),
            address(usdc),
            makeAddr("escrow"),
            MIN_BOND,
            address(this)
        );
        bonds = factory.I_BOND_MANAGER();
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFuzzCreateLandsWhereAccountOfSays(
        address operator,
        bytes32 pkSeed,
        bytes32 pkRoot,
        string calldata uri
    ) public {
        // ARRANGE
        bytes memory pk = abi.encodePacked(bytes16(pkSeed), bytes16(pkRoot));
        _fund(operator, MIN_BOND);
        address predicted = this.accountOfCall(operator, pk, uri);

        // ACT
        vm.prank(operator);
        AgentAccount account = factory.create(pk, uri, MIN_BOND, Policies.unlimited(), Policies.noGuardian());

        // ASSERT
        assertEq(address(account), predicted, "account not where accountOf said");
        assertEq(registry.ownerOf(account.I_AGENT_ID()), address(account), "account does not own its entry");
        assertEq(registry.getAgentWallet(account.I_AGENT_ID()), address(account), "account is not the agentWallet");
    }

    function testFuzzBondAtOrAboveMinimumIsTakenInFull(address operator, uint256 bond) public {
        // ARRANGE
        bond = bound(bond, MIN_BOND, WALLET);
        _fund(operator, WALLET);

        // ACT
        vm.prank(operator);
        AgentAccount account = factory.create(_pk(operator), "", bond, Policies.unlimited(), Policies.noGuardian());

        // ASSERT
        assertEq(bonds.bondOf(address(account)), bond, "bond not recorded in full");
        assertEq(usdc.balanceOf(address(bonds)), bond, "bond not held in full");
        assertEq(usdc.balanceOf(operator), WALLET - bond, "operator charged the wrong amount");
    }

    function testFuzzBondBelowMinimumIsRefused(address operator, uint256 bond) public {
        // ARRANGE
        bond = bound(bond, 0, MIN_BOND - 1);
        _fund(operator, WALLET);
        address predicted = factory.accountOf(operator, _pk(operator), "", Policies.unlimited(), Policies.noGuardian());

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(BondManager.BondManager__BondTooSmall.selector, MIN_BOND, bond));
        vm.prank(operator);
        factory.create(_pk(operator), "", bond, Policies.unlimited(), Policies.noGuardian());
        assertEq(predicted.code.length, 0, "a refused create left an account behind");
    }

    function testFuzzOnlyTheFactoryPostsBonds(address caller, address account, uint256 amount) public {
        // ARRANGE
        vm.assume(caller != address(factory));

        // ACT / ASSERT
        vm.expectRevert(BondManager.BondManager__NotFactory.selector);
        vm.prank(caller);
        bonds.post(account, caller, amount);
    }

    /// @dev External so the fuzzed calldata `uri` and memory `pk` can be passed to `accountOf` (calldata args).
    function accountOfCall(address operator, bytes calldata pk, string calldata uri) external view returns (address) {
        return factory.accountOf(operator, pk, uri, Policies.unlimited(), Policies.noGuardian());
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev Gives `operator` USDC and approves the bond manager. Rules out addresses that can't act as one.
    function _fund(address operator, uint256 amount) internal {
        assumeNotPrecompile(operator);
        assumeNotForgeAddress(operator);
        vm.assume(operator != address(0) && operator != address(bonds) && operator != address(factory));
        usdc.mint(operator, amount);
        vm.prank(operator);
        usdc.approve(address(bonds), type(uint256).max);
    }

    function _pk(address operator) internal pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(operator)));
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BondManager} from "src/BondManager.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {FactoryHandler} from "test/fuzz/handlers/FactoryHandler.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {Policies} from "test/utils/Policies.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev After any sequence of `create` calls by any operators and slashes by the spot-checker, these stay true.
contract BondManagerInvariantTest is StdInvariant, Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    uint256 internal constant MIN_BOND = 10e6;
    address internal constant TREASURY = address(0x7EA5);

    AgentFactory internal factory;
    BondManager internal bonds;
    MockIdentityRegistry internal registry;
    MockUsdc internal usdc;
    FactoryHandler internal handler;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        registry = new MockIdentityRegistry();
        usdc = new MockUsdc();
        MockStepVerifier verifier = new MockStepVerifier();
        ChannelEscrow escrow = new ChannelEscrow(
            makeAddr("owner"),
            IERC20(address(usdc)),
            new QueueDirectory(makeAddr("owner"), makeAddr("namer")),
            TREASURY,
            100
        );
        factory = new AgentFactory(
            SlhDsaStepVerifier(address(verifier)),
            IIdentityRegistry(address(registry)),
            address(usdc),
            address(escrow),
            MIN_BOND,
            address(this)
        );
        bonds = factory.I_BOND_MANAGER();
        bonds.setSpotChecker(makeAddr("spotChecker"));
        handler = new FactoryHandler(factory, usdc, verifier);

        targetContract(address(handler));
    }

    /*//////////////////////////////////////////////////////////////
                               INVARIANTS
    //////////////////////////////////////////////////////////////*/

    /// @dev Every USDC the bond manager holds is someone's recorded bond, and nothing is missing.
    function invariantHeldUsdcEqualsTotalBonds() public view {
        assertEq(usdc.balanceOf(address(bonds)), handler.s_totalBonds(), "held USDC differs from bonds posted");
    }

    /// @dev Every slashed unit went to the treasury, none was lost or made up.
    function invariantSlashedBondsReachTheTreasury() public view {
        assertEq(usdc.balanceOf(TREASURY), handler.s_slashedOut(), "slashed USDC went missing");
    }

    /// @dev Each account's bond is what its operator posted (at least the minimum), or zero once slashed.
    function invariantEachBondIsWhatWasPosted() public view {
        uint256 sum;
        for (uint256 i; i < handler.accountCount(); ++i) {
            address account = address(handler.s_accounts(i));
            uint256 bond = bonds.bondOf(account);
            assertEq(bond, handler.s_expectedBond(account), "an account's bond changed");
            if (handler.s_wasSlashed(account)) assertEq(bond, 0, "a slashed account kept a bond");
            else assertGe(bond, MIN_BOND, "a bond below the minimum");
            sum += bond;
        }
        assertEq(sum, usdc.balanceOf(address(bonds)), "bonds do not add up to the USDC held");
    }

    /// @dev Every account owns its own ERC-8004 entry and is its agentWallet; ids are never shared.
    function invariantEveryAccountOwnsItsAgentEntry() public view {
        for (uint256 i; i < handler.accountCount(); ++i) {
            AgentAccount account = handler.s_accounts(i);
            uint256 agentId = account.I_AGENT_ID();
            assertEq(agentId, i, "agent ids are not one per account, in order");
            assertEq(registry.ownerOf(agentId), address(account), "an account does not own its entry");
            assertEq(registry.getAgentWallet(agentId), address(account), "an account is not its agentWallet");
        }
    }

    /// @dev The factory's links never change.
    function invariantFactoryStaysTheOnlyPoster() public view {
        assertEq(bonds.I_FACTORY(), address(factory), "bond manager's factory changed");
    }
}

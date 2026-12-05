// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {Policies} from "test/utils/Policies.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev Against a fork of Hedera testnet: the real ERC-8004 IdentityRegistry and our live step verifier.
///      A fork has no Hedera token service, so `0x167` is mocked and the bond token is a mock USDC.
///      Needs the network, so it only runs with FORK=true:
///      FORK=true forge test --match-contract AgentFactoryForkTest -vv
contract AgentFactoryForkTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    IIdentityRegistry internal constant IDENTITY = IIdentityRegistry(0x8004A818BFB912233c491871b3d84c89A494BD9e);
    SlhDsaStepVerifier internal constant VERIFIER = SlhDsaStepVerifier(0xE61137F388DB84725338cD4376849893C1868cfE);
    address internal constant HTS = address(0x167);

    bytes internal constant PK = hex"cec401aa8d222d83ff336c9e45fa8f50c034550910211eacd6c1bcdfa0410c4f";
    string internal constant URI = "https://queue.example/agents/alice.json";
    uint256 internal constant BOND = 10e6;

    AgentFactory internal factory;
    MockUsdc internal usdc;
    address internal alice = makeAddr("alice");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.skip(!vm.envOr("FORK", false));
        vm.createSelectFork("hedera_testnet");
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        usdc = new MockUsdc();
        factory = new AgentFactory(VERIFIER, IDENTITY, address(usdc), makeAddr("escrow"), BOND, address(this));

        usdc.mint(alice, BOND);
        address bonds = address(factory.I_BOND_MANAGER());
        vm.prank(alice);
        usdc.approve(bonds, BOND);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testAccountRegistersItselfInTheLiveErc8004Registry() public {
        // ACT
        vm.prank(alice);
        AgentAccount account = factory.create(PK, URI, BOND, Policies.unlimited(), Policies.noGuardian());

        // ASSERT
        uint256 agentId = account.I_AGENT_ID();
        assertEq(IDENTITY.ownerOf(agentId), address(account), "account does not own its live agent entry");
        assertEq(IDENTITY.getAgentWallet(agentId), address(account), "account is not the live agentWallet");
        assertEq(IDENTITY.tokenURI(agentId), URI, "registration file not set");
        emit log_named_uint("agent id on the fork", agentId);
    }
}

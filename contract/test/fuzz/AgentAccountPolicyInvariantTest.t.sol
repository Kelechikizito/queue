// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Passkeys} from "test/utils/Passkeys.sol";
import {PolicyHandler} from "test/fuzz/handlers/PolicyHandler.sol";

/// @dev Whatever the agent signs and the guardian approves, in any order, over any days: through the agent's
///      own signed calls, no more than the day's daily limit leaves the account (approved calls are extra); only an approved call raises a
///      limit; and nothing the agent signs runs while it is frozen.
contract AgentAccountPolicyInvariantTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";
    uint256 internal constant GUARDIAN_KEY = 0xA11CE;
    bytes32 internal constant NODE = 0x3465af7d3115e2ff3b9fbed8288b7d2766481563c8de9d164190ad6885adce22;

    AgentAccount internal account;
    PolicyHandler internal handler;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));

        MockStepVerifier verifier = new MockStepVerifier();
        MockUsdc usdc = new MockUsdc();
        address payee = makeAddr("alice");
        address namer = makeAddr("namer");
        QueueDirectory directory = new QueueDirectory(makeAddr("owner"), namer);
        vm.prank(namer);
        directory.list("llama-70b.alice.queue.eth", payee, "", "");
        ChannelEscrow escrow =
            new ChannelEscrow(makeAddr("owner"), IERC20(address(usdc)), directory, makeAddr("treasury"), 100);

        account = new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            address(usdc),
            IIdentityRegistry(address(0)),
            "",
            address(escrow),
            AgentAccount.Policy({maxChannel: 10e6, dailyLimit: 25e6, maxApproval: 2e6}),
            Passkeys.guardianOf(GUARDIAN_KEY)
        );
        usdc.mint(address(account), 1_000_000e6);
        vm.prank(address(account));
        usdc.approve(address(escrow), type(uint256).max);

        handler = new PolicyHandler(account, verifier, PK, usdc, escrow, NODE, payee, GUARDIAN_KEY);
        targetContract(address(handler));
    }

    /*//////////////////////////////////////////////////////////////
                               INVARIANTS
    //////////////////////////////////////////////////////////////*/

    function invariant_NeverMoreThanTheDailyLimitLeavesInADay() public view {
        for (uint256 i; i < handler.daysSeen(); ++i) {
            uint256 day = handler.s_days(i);
            assertLe(
                handler.s_outOn(day), handler.s_highestLimitOn(day), "a day's spend went over its limit without a human"
            );
        }
    }

    function invariant_OnlyAnApprovedCallRaisesALimit() public view {
        assertFalse(handler.s_limitRose(), "a signed call loosened the policy without a human");
    }

    function invariant_NothingTheAgentSignsRunsWhileFrozen() public view {
        assertFalse(handler.s_ranWhileFrozen(), "a signed call ran while frozen");
    }
}

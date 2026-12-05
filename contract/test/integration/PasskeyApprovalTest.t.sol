// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";
import {Passkeys} from "test/utils/Passkeys.sol";

/// @dev The exception flow, through the real factory, escrow and directory, with real passkey signatures:
///      bob's agent asks for a channel over its cap, the call is held, his human approves it with a passkey,
///      the channel opens and alice is paid. And the bad day: bob's PQ key is stolen, the policy caps the loss,
///      the human rejects the rest and freezes the agent.
contract PasskeyApprovalTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes internal constant PK = hex"b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0";
    uint256 internal constant PASSKEY = 0xB0B5F1;
    string internal constant NAME = "llama-70b.alice.queue.eth";
    bytes32 internal constant NODE = 0x3465af7d3115e2ff3b9fbed8288b7d2766481563c8de9d164190ad6885adce22;

    MockStepVerifier internal verifier;
    MockUsdc internal usdc;
    ChannelEscrow internal escrow;
    AgentAccount internal bob;

    address internal alice = makeAddr("alice");
    address internal operator = makeAddr("operator");
    address internal relayer = makeAddr("relayer");
    address internal thief = makeAddr("thief");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));
        vm.warp(30 days + 12 hours);

        verifier = new MockStepVerifier();
        usdc = new MockUsdc();
        address namer = makeAddr("namer");
        QueueDirectory directory = new QueueDirectory(makeAddr("owner"), namer);
        vm.prank(namer);
        directory.list(NAME, alice, "Llama 3.3 70B", "https://alice.example/x402");
        escrow = new ChannelEscrow(makeAddr("owner"), IERC20(address(usdc)), directory, makeAddr("treasury"), 100);
        AgentFactory factory = new AgentFactory(
            SlhDsaStepVerifier(address(verifier)),
            IIdentityRegistry(address(new MockIdentityRegistry())),
            address(usdc),
            address(escrow),
            1e6,
            address(this)
        );

        // bob's operator creates his agent with the Makefile's default policy and a passkey
        usdc.mint(operator, 1e6);
        vm.startPrank(operator);
        usdc.approve(address(factory.I_BOND_MANAGER()), 1e6);
        bob = factory.create(
            PK,
            "https://queue.example/agents/bob.json",
            1e6,
            AgentAccount.Policy({maxChannel: 2e6, dailyLimit: 5e6, maxApproval: 2e6}),
            Passkeys.guardianOf(PASSKEY)
        );
        vm.stopPrank();
        usdc.mint(address(bob), 100e6);
        _bobSigns(address(usdc), abi.encodeCall(IERC20.approve, (address(escrow), type(uint256).max)));
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testHumanApprovesABigChannelWithAPasskey() public {
        // ACT 1: bob's agent asks for a 50 USDC channel; its cap is 2, so the account holds it
        bytes memory open = abi.encodeCall(ChannelEscrow.open, (NODE, alice, 50e6, 1 days));
        vm.recordLogs();
        uint256 id = _bobSigns(address(escrow), open);
        (uint256 heldId, AgentAccount.Hold reason) = _heldFrom(vm.getRecordedLogs());
        assertEq(heldId, id, "event names another call");
        assertEq(uint8(reason), uint8(AgentAccount.Hold.OverChannelCap), "held for the wrong reason");
        assertEq(usdc.balanceOf(address(escrow)), 0, "money locked before anyone approved");

        // ACT 2: the guardian page shows the call; the human approves with a passkey; the relayer sends it
        bytes32 subject = keccak256(abi.encode(id, bob.callHashOf(address(escrow), 0, open)));
        vm.prank(relayer);
        bytes memory result = bob.approve(
            id, address(escrow), 0, open, Passkeys.sign(PASSKEY, bob.passkeyChallenge(bob.OP_APPROVE(), subject))
        );
        uint256 channelId = abi.decode(result, (uint256));

        // ACT 3: 20 USDC of calls later, alice settles with bob's voucher
        verifier.markVerified(PK, bob.CTX_ERC1271(), abi.encodePacked(escrow.voucherDigest(channelId, 20e6)));
        vm.prank(alice);
        escrow.close(channelId, 20e6, 20e6, "");

        // ASSERT
        assertEq(usdc.balanceOf(alice), 20e6 - 20e6 / 100, "alice not paid");
        assertEq(usdc.balanceOf(address(bob)), 100e6 - 20e6, "bob's refund wrong");
        assertEq(bob.remainingToday(), 0, "the approved channel did not count toward the day");
    }

    function testStolenKeyLosesAtMostADayThenTheHumanStopsIt() public {
        // ACT 1: the thief has bob's PQ key and tries to take everything, then the most a day allows
        uint256 big = _bobSigns(address(usdc), abi.encodeCall(IERC20.transfer, (thief, 100e6)));
        _bobSigns(address(usdc), abi.encodeCall(IERC20.transfer, (thief, 5e6)));
        uint256 more = _bobSigns(address(usdc), abi.encodeCall(IERC20.transfer, (thief, 1)));

        // ASSERT: one day's limit got out; the rest waits for a human
        assertEq(usdc.balanceOf(thief), 5e6, "more than a day's limit left");
        assertTrue(bob.isPending(big) && bob.isPending(more), "over-limit calls not held");

        // ACT 2: the human rejects the big one and freezes the agent
        bytes32 subject = keccak256(abi.encode(big, bob.pendingOf(big).callHash));
        bob.reject(big, Passkeys.sign(PASSKEY, bob.passkeyChallenge(bob.OP_REJECT(), subject)));
        bob.freeze(Passkeys.sign(PASSKEY, bob.passkeyChallenge(bob.OP_FREEZE(), bytes32(0))));

        // ACT 3: a new day; the thief tries again, and tries to unfreeze
        vm.warp(block.timestamp + 1 days);
        uint256 next = _bobSigns(address(usdc), abi.encodeCall(IERC20.transfer, (thief, 5e6)));
        uint256 unfreeze = _bobSigns(address(bob), abi.encodeCall(AgentAccount.unfreeze, ()));

        // ASSERT: nothing more left, and nothing will without the passkey
        assertEq(usdc.balanceOf(thief), 5e6, "money left while frozen");
        assertTrue(bob.isFrozen(), "the thief unfroze the agent");
        assertTrue(bob.isPending(next) && bob.isPending(unfreeze), "calls ran while frozen");
        assertFalse(bob.isPending(big), "rejected call still waiting");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev bob's PQ key signs the call (mock verifier); the relayer carries it. Returns the nonce it used.
    function _bobSigns(address target, bytes memory data) internal returns (uint256 nonce) {
        nonce = bob.getNonce();
        verifier.markVerified(PK, bob.CTX_EXECUTE(), abi.encodePacked(bob.messageOf(nonce, target, 0, data)));
        vm.prank(relayer);
        bob.execute(target, 0, data, nonce);
    }

    function _heldFrom(Vm.Log[] memory logs) internal view returns (uint256 id, AgentAccount.Hold reason) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(bob) && logs[i].topics[0] == AgentAccount.ActionHeld.selector) {
                (,, uint8 r,) = abi.decode(logs[i].data, (uint256, bytes, uint8, uint256));
                return (uint256(logs[i].topics[1]), AgentAccount.Hold(r));
            }
        }
        revert("no ActionHeld");
    }
}

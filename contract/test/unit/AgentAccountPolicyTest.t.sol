// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier, Recorder} from "test/utils/AccountMocks.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev The spending policy: which signed calls run, which are held, and what a held call is. Against a real
///      escrow and directory; the mock verifier stands in for SLH-DSA.
/// @dev Policy here: channels up to 10 USDC, 25 USDC a day out, approvals up to 2 USDC.
contract AgentAccountPolicyTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";
    string internal constant NAME = "llama-70b.alice.queue.eth";
    bytes32 internal constant NODE = 0x3465af7d3115e2ff3b9fbed8288b7d2766481563c8de9d164190ad6885adce22;

    uint64 internal constant MAX_CHANNEL = 10e6;
    uint64 internal constant DAILY = 25e6;
    uint64 internal constant MAX_APPROVAL = 2e6;

    AgentAccount internal account;
    MockStepVerifier internal verifier;
    MockUsdc internal usdc;
    MockIdentityRegistry internal registry;
    ChannelEscrow internal escrow;
    Recorder internal recorder;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));
        vm.warp(30 days + 12 hours); // midday

        verifier = new MockStepVerifier();
        usdc = new MockUsdc();
        registry = new MockIdentityRegistry();
        recorder = new Recorder();

        address namer = makeAddr("namer");
        QueueDirectory directory = new QueueDirectory(makeAddr("owner"), namer);
        vm.prank(namer);
        directory.list(NAME, alice, "", "");
        escrow = new ChannelEscrow(makeAddr("owner"), IERC20(address(usdc)), directory, makeAddr("treasury"), 100);

        account = new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            address(usdc),
            IIdentityRegistry(address(registry)),
            "https://queue.example/agents/bob.json",
            address(escrow),
            _policy(MAX_CHANNEL, DAILY, MAX_APPROVAL),
            AgentAccount.Guardian({x: bytes32(0), y: bytes32(0)})
        );
        usdc.mint(address(account), 100e6);
        vm.deal(address(account), 10e8);
        _run(address(usdc), abi.encodeCall(IERC20.approve, (address(escrow), type(uint256).max)));
    }

    /*//////////////////////////////////////////////////////////////
                               TRANSFERS
    //////////////////////////////////////////////////////////////*/

    function testTransferWithinTheDailyLimitRuns() public {
        // ACT
        _run(address(usdc), _transfer(bob, DAILY));

        // ASSERT
        assertEq(usdc.balanceOf(bob), DAILY, "bob was not paid");
        assertEq(account.remainingToday(), 0, "the day's spend not counted");
    }

    function testTransferOverTheDailyLimitIsHeld() public {
        // ACT / ASSERT
        _expectHeld(address(usdc), 0, _transfer(bob, DAILY + 1), AgentAccount.Hold.OverDailyLimit);
        assertEq(usdc.balanceOf(bob), 0, "held transfer moved money");
    }

    function testDailyLimitAddsUpAcrossCalls() public {
        // ARRANGE
        _run(address(usdc), _transfer(bob, 15e6));

        // ACT / ASSERT: 15 + 15 is over 25
        _expectHeld(address(usdc), 0, _transfer(bob, 15e6), AgentAccount.Hold.OverDailyLimit);
        assertEq(usdc.balanceOf(bob), 15e6, "second transfer moved money");
        assertEq(account.remainingToday(), 10e6, "remaining wrong");
    }

    function testDailyLimitStartsAgainTheNextDay() public {
        // ARRANGE
        _run(address(usdc), _transfer(bob, DAILY));

        // ACT
        vm.warp(block.timestamp + 12 hours); // midnight UTC
        _run(address(usdc), _transfer(bob, DAILY));

        // ASSERT
        assertEq(usdc.balanceOf(bob), 2 * DAILY, "new day did not get a fresh limit");
    }

    function testHeldCallDoesNotCountTowardTheDay() public {
        // ARRANGE
        _expectHeld(address(usdc), 0, _transfer(bob, DAILY + 1), AgentAccount.Hold.OverDailyLimit);

        // ACT / ASSERT
        assertEq(account.remainingToday(), DAILY, "a held call used up the day");
    }

    /*//////////////////////////////////////////////////////////////
                                CHANNELS
    //////////////////////////////////////////////////////////////*/

    function testChannelWithinTheCapRunsAndCounts() public {
        // ACT
        bytes memory result = _run(address(escrow), _open(MAX_CHANNEL));

        // ASSERT
        uint256 id = abi.decode(result, (uint256));
        assertEq(escrow.channelOf(id).deposit, MAX_CHANNEL, "channel not opened");
        assertEq(account.remainingToday(), DAILY - MAX_CHANNEL, "deposit not counted toward the day");
    }

    function testChannelOverTheCapIsHeld() public {
        // ACT / ASSERT
        _expectHeld(address(escrow), 0, _open(MAX_CHANNEL + 1), AgentAccount.Hold.OverChannelCap);
        assertEq(usdc.balanceOf(address(escrow)), 0, "held channel locked money");
    }

    function testChannelsCountTowardTheDailyLimit() public {
        // ARRANGE: 10 + 10 of 25
        _run(address(escrow), _open(MAX_CHANNEL));
        _run(address(escrow), _open(MAX_CHANNEL));

        // ACT / ASSERT: a third would make 30
        _expectHeld(address(escrow), 0, _open(MAX_CHANNEL), AgentAccount.Hold.OverDailyLimit);
    }

    function testClosingAndTimingOutChannelsRun() public view {
        // ACT
        (AgentAccount.Hold close,) =
            account.checkPolicy(address(escrow), 0, abi.encodeCall(ChannelEscrow.close, (1, 1e6, 1e6, hex"01")));
        (AgentAccount.Hold timeout,) =
            account.checkPolicy(address(escrow), 0, abi.encodeCall(ChannelEscrow.timeout, (1)));

        // ASSERT
        assertEq(uint8(close), uint8(AgentAccount.Hold.None), "close held");
        assertEq(uint8(timeout), uint8(AgentAccount.Hold.None), "timeout held");
    }

    function testOtherEscrowCallsAreHeld() public {
        // ACT / ASSERT
        _expectHeld(address(escrow), 0, abi.encodeCall(ChannelEscrow.setFee, (0)), AgentAccount.Hold.UnknownCall);
    }

    /*//////////////////////////////////////////////////////////////
                               APPROVALS
    //////////////////////////////////////////////////////////////*/

    function testApprovalWithinTheCapRuns() public {
        // ACT
        _run(address(usdc), abi.encodeCall(IERC20.approve, (relayer, MAX_APPROVAL)));

        // ASSERT
        assertEq(usdc.allowance(address(account), relayer), MAX_APPROVAL, "approval not set");
    }

    function testApprovalOverTheCapIsHeld() public {
        // ACT / ASSERT
        _expectHeld(
            address(usdc),
            0,
            abi.encodeCall(IERC20.approve, (relayer, MAX_APPROVAL + 1)),
            AgentAccount.Hold.OverApprovalCap
        );
        assertEq(usdc.allowance(address(account), relayer), 0, "held approval set");
    }

    /// @dev The escrow only pulls through this account's own `open`, which the policy counts.
    function testApprovingTheEscrowIsNotCapped() public view {
        // ACT
        (AgentAccount.Hold reason,) =
            account.checkPolicy(address(usdc), 0, abi.encodeCall(IERC20.approve, (address(escrow), type(uint256).max)));

        // ASSERT
        assertEq(uint8(reason), uint8(AgentAccount.Hold.None), "escrow approval held");
    }

    function testOtherUsdcCallsAreHeld() public {
        // ACT / ASSERT
        _expectHeld(
            address(usdc),
            0,
            abi.encodeCall(IERC20.transferFrom, (bob, address(account), 1)),
            AgentAccount.Hold.UnknownCall
        );
    }

    /*//////////////////////////////////////////////////////////////
                          HBAR, UNKNOWN, REGISTRY
    //////////////////////////////////////////////////////////////*/

    function testHbarIsHeld() public {
        // ACT / ASSERT
        _expectHeld(bob, 1e8, "", AgentAccount.Hold.SendsHbar);
        assertEq(bob.balance, 0, "held HBAR moved");
    }

    function testUnknownContractIsHeldAndNotCalled() public {
        // ACT / ASSERT
        _expectHeld(address(recorder), 0, abi.encodeCall(Recorder.hit, (1)), AgentAccount.Hold.UnknownCall);
        assertEq(recorder.s_calls(), 0, "held call reached its target");
    }

    function testCallWithoutAFunctionIsHeld() public {
        // ACT / ASSERT
        _expectHeld(bob, 0, "", AgentAccount.Hold.UnknownCall);
        _expectHeld(address(usdc), 0, hex"a905", AgentAccount.Hold.UnknownCall);
    }

    function testUpdatingTheAgentFileRuns() public {
        // ACT
        _run(address(registry), abi.encodeCall(IIdentityRegistry.setAgentURI, (account.I_AGENT_ID(), "ipfs://new")));

        // ASSERT
        assertEq(registry.tokenURI(account.I_AGENT_ID()), "ipfs://new", "agent file not updated");
    }

    function testGivingAwayTheAgentEntryIsHeld() public {
        // ACT / ASSERT
        bytes memory data = abi.encodeWithSignature(
            "transferFrom(address,address,uint256)", address(account), bob, account.I_AGENT_ID()
        );
        _expectHeld(address(registry), 0, data, AgentAccount.Hold.UnknownCall);
        assertEq(registry.ownerOf(account.I_AGENT_ID()), address(account), "agent entry moved");
    }

    /*//////////////////////////////////////////////////////////////
                              THE POLICY
    //////////////////////////////////////////////////////////////*/

    function testConstructorSetsThePolicy() public view {
        // ACT
        AgentAccount.Policy memory p = account.getPolicy();

        // ASSERT
        assertEq(p.maxChannel, MAX_CHANNEL, "channel cap");
        assertEq(p.dailyLimit, DAILY, "daily limit");
        assertEq(p.maxApproval, MAX_APPROVAL, "approval cap");
    }

    function testTighteningThePolicyRuns() public {
        // ARRANGE
        bytes memory data = _setPolicy(5e6, 10e6, 0);
        uint256 nonce = _signNext(address(account), data);

        // ACT
        vm.expectEmit(false, false, false, true, address(account));
        emit AgentAccount.PolicySet(5e6, 10e6, 0);
        account.execute(address(account), 0, data, nonce);

        // ASSERT
        assertEq(account.getPolicy().dailyLimit, 10e6, "policy not tightened");
        assertEq(account.remainingToday(), 10e6, "remaining not under the new limit");
    }

    function testLooseningAnyLimitIsHeld() public {
        // ACT / ASSERT: each field on its own
        _expectHeld(
            address(account), 0, _setPolicy(MAX_CHANNEL + 1, DAILY, MAX_APPROVAL), AgentAccount.Hold.LoosensPolicy
        );
        _expectHeld(
            address(account), 0, _setPolicy(MAX_CHANNEL, DAILY + 1, MAX_APPROVAL), AgentAccount.Hold.LoosensPolicy
        );
        _expectHeld(
            address(account), 0, _setPolicy(MAX_CHANNEL, DAILY, MAX_APPROVAL + 1), AgentAccount.Hold.LoosensPolicy
        );
        assertEq(account.getPolicy().dailyLimit, DAILY, "policy loosened");
    }

    function testPolicyCanOnlyBeSetThroughASignedCall() public {
        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__NotSelf.selector);
        vm.prank(relayer);
        account.setPolicy(_policy(0, 0, 0));
        vm.expectRevert(AgentAccount.AgentAccount__NotSelf.selector);
        account.cancel(0);
    }

    /*//////////////////////////////////////////////////////////////
                              HELD CALLS
    //////////////////////////////////////////////////////////////*/

    function testHeldCallIsStoredByItsNonceAndSpendsTheSignature() public {
        // ARRANGE
        uint256 id = account.getNonce();
        bytes memory data = _transfer(bob, DAILY + 1);

        // ACT
        _expectHeld(address(usdc), 0, data, AgentAccount.Hold.OverDailyLimit);

        // ASSERT
        AgentAccount.Pending memory held = account.pendingOf(id);
        assertEq(held.callHash, account.callHashOf(address(usdc), 0, data), "stored the wrong call");
        assertEq(held.expiresAt, block.timestamp + account.PENDING_TTL(), "wrong expiry");
        assertTrue(account.isPending(id), "not pending");
        assertEq(account.getNonce(), id + 1, "nonce did not move on");
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongNonce.selector, id + 1, id));
        account.execute(address(usdc), 0, data, id);
    }

    function testHeldCallExpiresAfterADay() public {
        // ARRANGE
        uint256 id = account.getNonce();
        _expectHeld(bob, 1e8, "", AgentAccount.Hold.SendsHbar);

        // ACT
        vm.warp(block.timestamp + account.PENDING_TTL());

        // ASSERT
        assertFalse(account.isPending(id), "still pending after a day");
    }

    function testCancelDropsAHeldCall() public {
        // ARRANGE
        uint256 id = account.getNonce();
        _expectHeld(bob, 1e8, "", AgentAccount.Hold.SendsHbar);

        bytes memory data = abi.encodeCall(AgentAccount.cancel, (id));
        uint256 nonce = _signNext(address(account), data);

        // ACT
        vm.expectEmit(true, false, false, false, address(account));
        emit AgentAccount.ActionCancelled(id);
        account.execute(address(account), 0, data, nonce);

        // ASSERT
        assertFalse(account.isPending(id), "still pending");
        assertEq(account.pendingOf(id).callHash, bytes32(0), "not deleted");
    }

    function testCancellingNothingReverts() public {
        // ARRANGE
        bytes memory data = abi.encodeCall(AgentAccount.cancel, (99));
        uint256 nonce = account.getNonce();
        _sign(nonce, address(account), 0, data);

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__CallFailed.selector,
                abi.encodeWithSelector(AgentAccount.AgentAccount__NotPending.selector, 99)
            )
        );
        account.execute(address(account), 0, data, nonce);
    }

    function testOtherCallsToItselfAreHeld() public {
        // ACT / ASSERT
        bytes memory data = abi.encodeCall(AgentAccount.execute, (address(usdc), 0, "", 9));
        _expectHeld(address(account), 0, data, AgentAccount.Hold.UnknownCall);
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev Signs `data` to `target` at the next nonce and has the relayer execute it.
    function _run(address target, bytes memory data) internal returns (bytes memory) {
        uint256 nonce = account.getNonce();
        _sign(nonce, target, 0, data);
        vm.prank(relayer);
        return account.execute(target, 0, data, nonce);
    }

    /// @dev Signs and executes, expecting the call to be held for `reason`.
    function _expectHeld(address target, uint256 value, bytes memory data, AgentAccount.Hold reason) internal {
        uint256 nonce = account.getNonce();
        _sign(nonce, target, value, data);
        vm.expectEmit(true, true, false, true, address(account));
        emit AgentAccount.ActionHeld(nonce, target, value, data, reason, block.timestamp + account.PENDING_TTL());
        vm.prank(relayer);
        bytes memory result = account.execute(target, value, data, nonce);
        assertEq(result.length, 0, "held call returned something");
    }

    function _signNext(address target, bytes memory data) internal returns (uint256 nonce) {
        nonce = account.getNonce();
        _sign(nonce, target, 0, data);
    }

    function _sign(uint256 nonce, address target, uint256 value, bytes memory data) internal {
        verifier.markVerified(
            PK, account.CTX_EXECUTE(), abi.encodePacked(account.messageOf(nonce, target, value, data))
        );
    }

    function _transfer(address to, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeCall(IERC20.transfer, (to, amount));
    }

    function _open(uint256 amount) internal view returns (bytes memory) {
        return abi.encodeCall(ChannelEscrow.open, (NODE, alice, amount, 1 days));
    }

    function _setPolicy(uint64 maxChannel, uint64 dailyLimit, uint64 maxApproval) internal pure returns (bytes memory) {
        return abi.encodeCall(AgentAccount.setPolicy, (_policy(maxChannel, dailyLimit, maxApproval)));
    }

    function _policy(uint64 maxChannel, uint64 dailyLimit, uint64 maxApproval)
        internal
        pure
        returns (AgentAccount.Policy memory)
    {
        return AgentAccount.Policy({maxChannel: maxChannel, dailyLimit: dailyLimit, maxApproval: maxApproval});
    }
}

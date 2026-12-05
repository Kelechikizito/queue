// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Passkeys} from "test/utils/Passkeys.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev The guardian's passkey: approve, reject, freeze, tighten. Real P-256 WebAuthn signatures; the mock
///      verifier stands in for SLH-DSA.
/// @dev Policy here: 25 USDC a day out, channels up to 10 USDC, approvals up to 2 USDC.
contract AgentAccountGuardianTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";
    uint256 internal constant GUARDIAN_KEY = 0xA11CE;
    uint256 internal constant OTHER_KEY = 0xB0B;
    uint64 internal constant DAILY = 25e6;

    AgentAccount internal account;
    MockStepVerifier internal verifier;
    MockUsdc internal usdc;

    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));
        vm.warp(30 days + 12 hours);

        verifier = new MockStepVerifier();
        usdc = new MockUsdc();
        account = _newAccount(Passkeys.guardianOf(GUARDIAN_KEY));
        usdc.mint(address(account), 100e6);
    }

    /*//////////////////////////////////////////////////////////////
                                APPROVE
    //////////////////////////////////////////////////////////////*/

    function testGuardianApprovesAHeldCall() public {
        // ARRANGE
        bytes memory data = _transfer(bob, 40e6);
        uint256 id = _hold(address(usdc), data);

        // ACT
        vm.expectEmit(true, false, false, false, address(account));
        emit AgentAccount.ActionApproved(id);
        vm.prank(relayer);
        bytes memory result = account.approve(id, address(usdc), 0, data, _approval(GUARDIAN_KEY, id, data));

        // ASSERT
        assertTrue(abi.decode(result, (bool)), "call did not run");
        assertEq(usdc.balanceOf(bob), 40e6, "bob was not paid");
        assertFalse(account.isPending(id), "still pending");
        assertEq(account.remainingToday(), 0, "approved spend not counted toward the day");
        assertEq(account.getGuardianNonce(), 1, "guardian nonce did not move on");
    }

    function testApprovalRunsOnlyTheHeldCall() public {
        // ARRANGE
        uint256 id = _hold(address(usdc), _transfer(bob, 40e6));
        bytes memory other = _transfer(makeAddr("mallory"), 40e6);

        // ACT / ASSERT
        WebAuthn.WebAuthnAuth memory bad = _approval(GUARDIAN_KEY, id, other);
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongCall.selector, id));
        account.approve(id, address(usdc), 0, other, bad);
    }

    function testApprovalWorksOnce() public {
        // ARRANGE
        bytes memory data = _transfer(bob, 40e6);
        uint256 id = _hold(address(usdc), data);
        WebAuthn.WebAuthnAuth memory auth = _approval(GUARDIAN_KEY, id, data);
        account.approve(id, address(usdc), 0, data, auth);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__NotPending.selector, id));
        account.approve(id, address(usdc), 0, data, auth);
        assertEq(usdc.balanceOf(bob), 40e6, "paid twice");
    }

    function testApprovalForOneCallCannotApproveAnother() public {
        // ARRANGE: the same call held twice
        bytes memory data = _transfer(bob, 40e6);
        uint256 first = _hold(address(usdc), data);
        uint256 second = _hold(address(usdc), data);

        // ACT / ASSERT
        WebAuthn.WebAuthnAuth memory bad = _approval(GUARDIAN_KEY, first, data);
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.approve(second, address(usdc), 0, data, bad);
    }

    function testAnotherPasskeyCannotApprove() public {
        // ARRANGE
        bytes memory data = _transfer(bob, 40e6);
        uint256 id = _hold(address(usdc), data);

        // ACT / ASSERT
        WebAuthn.WebAuthnAuth memory bad = _approval(OTHER_KEY, id, data);
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.approve(id, address(usdc), 0, data, bad);
    }

    function testTamperedAssertionCannotApprove() public {
        // ARRANGE
        bytes memory data = _transfer(bob, 40e6);
        uint256 id = _hold(address(usdc), data);
        WebAuthn.WebAuthnAuth memory auth = _approval(GUARDIAN_KEY, id, data);
        auth.authenticatorData[32] = 0x01; // user present, but not verified (no fingerprint, face or PIN)

        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.approve(id, address(usdc), 0, data, auth);
    }

    function testExpiredCallCannotBeApproved() public {
        // ARRANGE
        bytes memory data = _transfer(bob, 40e6);
        uint256 id = _hold(address(usdc), data);
        WebAuthn.WebAuthnAuth memory auth = _approval(GUARDIAN_KEY, id, data);

        // ACT
        vm.warp(block.timestamp + account.PENDING_TTL());

        // ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__Expired.selector, id));
        account.approve(id, address(usdc), 0, data, auth);
    }

    function testWithoutAGuardianNothingCanBeApproved() public {
        // ARRANGE
        account = _newAccount(Policies.noGuardian());
        usdc.mint(address(account), 100e6);
        bytes memory data = _transfer(bob, 40e6);
        uint256 id = _hold(address(usdc), data);

        // ACT / ASSERT
        WebAuthn.WebAuthnAuth memory bad = _approval(GUARDIAN_KEY, id, data);
        vm.expectRevert(AgentAccount.AgentAccount__NoGuardian.selector);
        account.approve(id, address(usdc), 0, data, bad);
    }

    function testPasskeyCannotApproveACallNobodySigned() public {
        // ARRANGE: no call held under 0
        bytes memory data = _transfer(bob, 40e6);

        // ACT / ASSERT
        WebAuthn.WebAuthnAuth memory bad = _approval(GUARDIAN_KEY, 0, data);
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__NotPending.selector, 0));
        account.approve(0, address(usdc), 0, data, bad);
    }

    /*//////////////////////////////////////////////////////////////
                                 REJECT
    //////////////////////////////////////////////////////////////*/

    function testGuardianRejectsAHeldCall() public {
        // ARRANGE
        bytes memory data = _transfer(bob, 40e6);
        uint256 id = _hold(address(usdc), data);
        bytes32 subject = keccak256(abi.encode(id, account.callHashOf(address(usdc), 0, data)));

        // ACT
        vm.expectEmit(true, false, false, false, address(account));
        emit AgentAccount.ActionRejected(id);
        account.reject(id, _sign(GUARDIAN_KEY, account.OP_REJECT(), subject));

        // ASSERT
        assertEq(account.pendingOf(id).callHash, bytes32(0), "not deleted");
        WebAuthn.WebAuthnAuth memory bad = _approval(GUARDIAN_KEY, id, data);
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__NotPending.selector, id));
        account.approve(id, address(usdc), 0, data, bad);
    }

    function testRejectSignatureCannotApprove() public {
        // ARRANGE
        bytes memory data = _transfer(bob, 40e6);
        uint256 id = _hold(address(usdc), data);
        bytes32 subject = keccak256(abi.encode(id, account.callHashOf(address(usdc), 0, data)));

        // ACT / ASSERT
        WebAuthn.WebAuthnAuth memory bad = _sign(GUARDIAN_KEY, account.OP_REJECT(), subject);
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.approve(id, address(usdc), 0, data, bad);
    }

    /*//////////////////////////////////////////////////////////////
                                 FREEZE
    //////////////////////////////////////////////////////////////*/

    function testFreezeHoldsEveryCall() public {
        // ARRANGE
        _freeze();

        // ACT: a small transfer that would normally run
        uint256 nonce = _signNext(address(usdc), _transfer(bob, 1e6));
        vm.expectEmit(true, true, false, true, address(account));
        emit AgentAccount.ActionHeld(
            nonce,
            address(usdc),
            0,
            _transfer(bob, 1e6),
            AgentAccount.Hold.Frozen,
            block.timestamp + account.PENDING_TTL()
        );
        account.execute(address(usdc), 0, _transfer(bob, 1e6), nonce);

        // ASSERT
        assertTrue(account.isFrozen(), "not frozen");
        assertEq(usdc.balanceOf(bob), 0, "money moved while frozen");
    }

    function testGuardianCanStillApproveWhileFrozen() public {
        // ARRANGE
        _freeze();
        bytes memory data = _transfer(bob, 1e6);
        uint256 id = _hold(address(usdc), data);

        // ACT
        account.approve(id, address(usdc), 0, data, _approval(GUARDIAN_KEY, id, data));

        // ASSERT
        assertEq(usdc.balanceOf(bob), 1e6, "approved call did not run");
        assertTrue(account.isFrozen(), "approving unfroze");
    }

    function testUnfreezeNeedsTheAgentAndTheGuardian() public {
        // ARRANGE: the agent signs `unfreeze`, which is held like everything else
        _freeze();
        bytes memory data = abi.encodeCall(AgentAccount.unfreeze, ());
        uint256 id = _hold(address(account), data);

        // ACT
        account.approve(id, address(account), 0, data, _approval(GUARDIAN_KEY, id, data));

        // ASSERT
        assertFalse(account.isFrozen(), "still frozen");
        _run(address(usdc), _transfer(bob, 1e6));
        assertEq(usdc.balanceOf(bob), 1e6, "calls still held");
    }

    function testFreezeSignatureWorksOnce() public {
        // ARRANGE: freeze, unfreeze, then replay the freeze
        WebAuthn.WebAuthnAuth memory auth = _sign(GUARDIAN_KEY, account.OP_FREEZE(), bytes32(0));
        account.freeze(auth);
        bytes memory data = abi.encodeCall(AgentAccount.unfreeze, ());
        uint256 id = _hold(address(account), data);
        account.approve(id, address(account), 0, data, _approval(GUARDIAN_KEY, id, data));

        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.freeze(auth);
    }

    function testAnotherPasskeyCannotFreeze() public {
        // ACT / ASSERT
        WebAuthn.WebAuthnAuth memory bad = _sign(OTHER_KEY, account.OP_FREEZE(), bytes32(0));
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.freeze(bad);
    }

    /*//////////////////////////////////////////////////////////////
                          POLICY AND GUARDIAN
    //////////////////////////////////////////////////////////////*/

    function testGuardianTightensThePolicyAlone() public {
        // ARRANGE
        AgentAccount.Policy memory next = AgentAccount.Policy({maxChannel: 1e6, dailyLimit: 1e6, maxApproval: 0});

        // ACT
        account.tighten(next, _sign(GUARDIAN_KEY, account.OP_TIGHTEN(), keccak256(abi.encode(next))));

        // ASSERT
        assertEq(account.getPolicy().dailyLimit, 1e6, "not tightened");
    }

    function testGuardianCannotLoosenThePolicyAlone() public {
        // ARRANGE
        AgentAccount.Policy memory next =
            AgentAccount.Policy({maxChannel: 10e6, dailyLimit: DAILY + 1, maxApproval: 2e6});
        WebAuthn.WebAuthnAuth memory auth = _sign(GUARDIAN_KEY, account.OP_TIGHTEN(), keccak256(abi.encode(next)));

        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__NotTighter.selector);
        account.tighten(next, auth);
    }

    function testLooseningNeedsTheAgentAndTheGuardian() public {
        // ARRANGE: the agent signs a looser policy, which is held
        AgentAccount.Policy memory next = AgentAccount.Policy({maxChannel: 50e6, dailyLimit: 100e6, maxApproval: 5e6});
        bytes memory data = abi.encodeCall(AgentAccount.setPolicy, (next));
        uint256 id = _hold(address(account), data);

        // ACT
        account.approve(id, address(account), 0, data, _approval(GUARDIAN_KEY, id, data));

        // ASSERT
        assertEq(account.getPolicy().dailyLimit, 100e6, "not loosened");
    }

    function testChangingTheGuardianNeedsTheAgentAndTheCurrentGuardian() public {
        // ARRANGE
        bytes memory data = abi.encodeCall(AgentAccount.setGuardian, (Passkeys.guardianOf(OTHER_KEY)));
        uint256 id = _hold(address(account), data);

        // ACT
        account.approve(id, address(account), 0, data, _approval(GUARDIAN_KEY, id, data));

        // ASSERT: the new passkey works, the old one no longer does
        assertEq(account.getGuardian().x, Passkeys.guardianOf(OTHER_KEY).x, "guardian not changed");
        WebAuthn.WebAuthnAuth memory bad = _sign(GUARDIAN_KEY, account.OP_FREEZE(), bytes32(0));
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.freeze(bad);
        account.freeze(_sign(OTHER_KEY, account.OP_FREEZE(), bytes32(0)));
        assertTrue(account.isFrozen(), "new guardian cannot freeze");
    }

    function testAnInvalidGuardianKeyIsRefused() public {
        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadGuardianKey.selector);
        _newAccount(AgentAccount.Guardian({x: bytes32(uint256(1)), y: bytes32(uint256(2))}));
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _newAccount(AgentAccount.Guardian memory guardian) internal returns (AgentAccount) {
        return new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            address(usdc),
            IIdentityRegistry(address(0)),
            "",
            address(0),
            AgentAccount.Policy({maxChannel: 10e6, dailyLimit: DAILY, maxApproval: 2e6}),
            guardian
        );
    }

    /// @dev Signs and executes a call the policy holds; returns its id.
    function _hold(address target, bytes memory data) internal returns (uint256 id) {
        id = _signNext(target, data);
        vm.prank(relayer);
        account.execute(target, 0, data, id);
        assertTrue(account.isPending(id), "call was not held");
    }

    function _run(address target, bytes memory data) internal {
        uint256 nonce = _signNext(target, data);
        account.execute(target, 0, data, nonce);
    }

    function _signNext(address target, bytes memory data) internal returns (uint256 nonce) {
        nonce = account.getNonce();
        verifier.markVerified(PK, account.CTX_EXECUTE(), abi.encodePacked(account.messageOf(nonce, target, 0, data)));
    }

    function _freeze() internal {
        account.freeze(_sign(GUARDIAN_KEY, account.OP_FREEZE(), bytes32(0)));
    }

    /// @dev The passkey's approval of the call held under `id`.
    function _approval(uint256 key, uint256 id, bytes memory data)
        internal
        view
        returns (WebAuthn.WebAuthnAuth memory)
    {
        // the held call is to `usdc` or to the account itself; the hash is of whatever was held
        bytes32 callHash = account.pendingOf(id).callHash;
        if (callHash == bytes32(0)) callHash = account.callHashOf(address(usdc), 0, data);
        return _sign(key, account.OP_APPROVE(), keccak256(abi.encode(id, callHash)));
    }

    function _sign(uint256 key, bytes32 op, bytes32 subject) internal view returns (WebAuthn.WebAuthnAuth memory) {
        return Passkeys.sign(key, account.passkeyChallenge(op, subject));
    }

    function _transfer(address to, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeCall(IERC20.transfer, (to, amount));
    }
}

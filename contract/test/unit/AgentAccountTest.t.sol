// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {HederaTokens} from "src/hedera/HederaTokens.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier, Recorder, Reenterer} from "test/utils/AccountMocks.sol";

/// @dev Unit tests with a mock verifier: the test marks a message as signed, so each test checks one
///      rule. The real-signature path is in `AgentAccountNobleTest`.
contract AgentAccountTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    address internal constant USDC = 0x0000000000000000000000000000000000068cDa;
    int64 internal constant HTS_SUCCESS = 22;
    bytes4 internal constant ERC1271_YES = 0x1626ba7e;
    bytes4 internal constant ERC1271_NO = 0xffffffff;

    /// @dev One HBAR in tinybars, the unit `msg.value` has inside Hedera's EVM.
    uint256 internal constant ONE_HBAR = 1e8;

    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";

    IIdentityRegistry internal constant NO_REGISTRY = IIdentityRegistry(address(0));

    AgentAccount internal account;
    MockStepVerifier internal verifier;
    Recorder internal recorder;

    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        verifier = new MockStepVerifier();
        recorder = new Recorder();
        account = new AgentAccount(SlhDsaStepVerifier(address(verifier)), PK, address(0), NO_REGISTRY, "");
        vm.deal(address(account), 10 * ONE_HBAR);
    }

    /*//////////////////////////////////////////////////////////////
                                EXECUTE
    //////////////////////////////////////////////////////////////*/

    function testExecutesASignedCall() public {
        // ARRANGE
        bytes memory data = abi.encodeCall(Recorder.hit, (21));
        _sign(0, address(recorder), ONE_HBAR, data);

        // ACT
        vm.expectEmit(true, true, false, true, address(account));
        emit AgentAccount.Executed(0, address(recorder), ONE_HBAR, data);
        vm.prank(relayer);
        bytes memory result = account.execute(address(recorder), ONE_HBAR, data, 0);

        // ASSERT
        assertEq(abi.decode(result, (uint256)), 42, "target's answer not returned");
        assertEq(recorder.s_calls(), 1, "target not called");
        assertEq(recorder.s_lastValue(), ONE_HBAR, "HBAR not sent with the call");
        assertEq(account.getNonce(), 1, "nonce did not move on");
    }

    function testSendsHbarToAPlainAddress() public {
        // ARRANGE
        _sign(0, bob, 3 * ONE_HBAR, "");

        // ACT
        account.execute(bob, 3 * ONE_HBAR, "", 0);

        // ASSERT
        assertEq(bob.balance, 3 * ONE_HBAR, "bob did not get the HBAR");
        assertEq(address(account).balance, 7 * ONE_HBAR, "account balance wrong");
    }

    function testUnsignedCallReverts() public {
        // ARRANGE
        bytes32 message = account.messageOf(0, bob, ONE_HBAR, "");

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__NotSigned.selector, message));
        account.execute(bob, ONE_HBAR, "", 0);
    }

    function testWrongNonceReverts() public {
        // ARRANGE
        _sign(5, bob, ONE_HBAR, "");

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongNonce.selector, 0, 5));
        account.execute(bob, ONE_HBAR, "", 5);
    }

    function testSignedCallRunsOnlyOnce() public {
        // ARRANGE
        _sign(0, bob, ONE_HBAR, "");
        account.execute(bob, ONE_HBAR, "", 0);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongNonce.selector, 1, 0));
        account.execute(bob, ONE_HBAR, "", 0);
        assertEq(bob.balance, ONE_HBAR, "paid twice");
    }

    function testSameCallUnderTheNextNonceNeedsItsOwnSignature() public {
        // ARRANGE
        _sign(0, bob, ONE_HBAR, "");
        account.execute(bob, ONE_HBAR, "", 0);

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__NotSigned.selector, account.messageOf(1, bob, ONE_HBAR, "")
            )
        );
        account.execute(bob, ONE_HBAR, "", 1);
    }

    function testChangedValueIsNotSigned() public {
        // ARRANGE
        _sign(0, bob, ONE_HBAR, "");

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__NotSigned.selector, account.messageOf(0, bob, 2 * ONE_HBAR, "")
            )
        );
        account.execute(bob, 2 * ONE_HBAR, "", 0);
    }

    function testChangedTargetIsNotSigned() public {
        // ARRANGE
        _sign(0, bob, ONE_HBAR, "");
        address mallory = makeAddr("mallory");

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__NotSigned.selector, account.messageOf(0, mallory, ONE_HBAR, "")
            )
        );
        account.execute(mallory, ONE_HBAR, "", 0);
    }

    function testChangedDataIsNotSigned() public {
        // ARRANGE
        bytes memory signed = abi.encodeCall(Recorder.hit, (1));
        bytes memory sent = abi.encodeCall(Recorder.hit, (2));
        _sign(0, address(recorder), 0, signed);

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__NotSigned.selector, account.messageOf(0, address(recorder), 0, sent)
            )
        );
        account.execute(address(recorder), 0, sent, 0);
    }

    function testOtherChainIsNotSigned() public {
        // ARRANGE
        _sign(0, bob, ONE_HBAR, "");
        bytes32 here = account.messageOf(0, bob, ONE_HBAR, "");

        // ACT
        vm.chainId(295);
        bytes32 there = account.messageOf(0, bob, ONE_HBAR, "");

        // ASSERT
        assertTrue(here != there, "chain id not in the message");
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__NotSigned.selector, there));
        account.execute(bob, ONE_HBAR, "", 0);
    }

    function testOtherAccountWithTheSameKeyIsNotSigned() public {
        // ARRANGE
        AgentAccount twin = new AgentAccount(SlhDsaStepVerifier(address(verifier)), PK, address(0), NO_REGISTRY, "");
        vm.deal(address(twin), ONE_HBAR);
        _sign(0, bob, ONE_HBAR, "");

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(AgentAccount.AgentAccount__NotSigned.selector, twin.messageOf(0, bob, ONE_HBAR, ""))
        );
        twin.execute(bob, ONE_HBAR, "", 0);
    }

    function testRevertingCallKeepsTheNonce() public {
        // ARRANGE
        bytes memory data = abi.encodeCall(Recorder.fail, ());
        _sign(0, address(recorder), 0, data);

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__CallFailed.selector, abi.encodeWithSignature("Error(string)", "nope")
            )
        );
        account.execute(address(recorder), 0, data, 0);
        assertEq(account.getNonce(), 0, "nonce used by a failed call");
    }

    function testCallCannotReenterTheAccount() public {
        // ARRANGE
        Reenterer reenterer = new Reenterer();
        bytes memory inner = abi.encodeCall(Recorder.hit, (1));
        bytes memory outer =
            abi.encodeCall(Reenterer.again, (address(account), address(recorder), 0, inner, uint256(1)));
        _sign(0, address(reenterer), 0, outer);
        _sign(1, address(recorder), 0, inner);

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__CallFailed.selector,
                abi.encodeWithSignature("Error(string)", "re-entry blocked")
            )
        );
        account.execute(address(reenterer), 0, outer, 0);
        assertEq(recorder.s_calls(), 0, "inner call ran");
    }

    /*//////////////////////////////////////////////////////////////
                                ERC-1271
    //////////////////////////////////////////////////////////////*/

    function test1271SaysYesWhenVerified() public {
        // ARRANGE
        bytes32 hash = keccak256("ENSIP-28 consent");
        verifier.markVerified(PK, account.CTX_ERC1271(), abi.encodePacked(hash));

        // ACT / ASSERT
        assertEq(account.isValidSignature(hash, hex"01"), ERC1271_YES, "verified hash refused");
    }

    function test1271SaysNoOtherwise() public view {
        // ACT / ASSERT
        assertEq(account.isValidSignature(keccak256("never signed"), hex"01"), ERC1271_NO, "unsigned hash accepted");
    }

    function testExecuteSignatureIsNotA1271Signature() public {
        // ARRANGE
        bytes32 message = _sign(0, bob, ONE_HBAR, "");

        // ACT / ASSERT
        assertEq(account.isValidSignature(message, hex"01"), ERC1271_NO, "execute signature passed as ERC-1271");
    }

    function test1271SignatureCannotExecute() public {
        // ARRANGE
        bytes32 message = account.messageOf(0, bob, ONE_HBAR, "");
        verifier.markVerified(PK, account.CTX_ERC1271(), abi.encodePacked(message));

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__NotSigned.selector, message));
        account.execute(bob, ONE_HBAR, "", 0);
    }

    /*//////////////////////////////////////////////////////////////
                         HBAR, USDC, CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    function testReceivesHbar() public {
        // ARRANGE
        vm.deal(bob, ONE_HBAR);

        // ACT
        vm.prank(bob);
        (bool ok,) = address(account).call{value: ONE_HBAR}("");

        // ASSERT
        assertTrue(ok, "plain transfer refused");
        assertEq(address(account).balance, 11 * ONE_HBAR, "HBAR not received");
    }

    function testAssociatesUsdc() public {
        // ARRANGE
        _etchHts(HTS_SUCCESS);

        // ACT
        AgentAccount linked = new AgentAccount(SlhDsaStepVerifier(address(verifier)), PK, USDC, NO_REGISTRY, "");

        // ASSERT
        assertEq(MockHts(HTS).s_account(), address(linked), "associated the wrong account");
        assertEq(MockHts(HTS).s_token(), USDC, "associated the wrong token");
    }

    function testAssociationFailureReverts() public {
        // ARRANGE
        int64 tokenNotFound = 167;
        _etchHts(tokenNotFound);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(HederaTokens.HederaTokens__AssociateFailed.selector, tokenNotFound));
        new AgentAccount(SlhDsaStepVerifier(address(verifier)), PK, USDC, NO_REGISTRY, "");
    }

    function testAssociationWithoutHtsReverts() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(HederaTokens.HederaTokens__AssociateFailed.selector, int64(-1)));
        new AgentAccount(SlhDsaStepVerifier(address(verifier)), PK, USDC, NO_REGISTRY, "");
    }

    function testRejectsBadKeyLength() public {
        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadKeyLength.selector);
        new AgentAccount(SlhDsaStepVerifier(address(verifier)), hex"0011", address(0), NO_REGISTRY, "");
    }

    function testRejectsZeroVerifier() public {
        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__ZeroAddress.selector);
        new AgentAccount(SlhDsaStepVerifier(address(0)), PK, address(0), NO_REGISTRY, "");
    }

    function testStoresTheKey() public view {
        // ACT / ASSERT
        assertEq(account.publicKey(), PK, "key not stored as given");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev Marks the call as signed under `CTX_EXECUTE`, as the step verifier would after a real check.
    function _sign(uint256 nonce, address target, uint256 value, bytes memory data) internal returns (bytes32 message) {
        message = account.messageOf(nonce, target, value, data);
        verifier.markVerified(PK, account.CTX_EXECUTE(), abi.encodePacked(message));
    }

    function _etchHts(int64 code) internal {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(uint64(code))));
    }
}

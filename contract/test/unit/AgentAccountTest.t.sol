// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {HederaTokens} from "src/hedera/HederaTokens.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

import {MockHts, MockStepVerifier, Recorder, ReentrantToken} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev Unit tests with a mock verifier: the test marks a message as signed, so each test checks one
///      rule. The real-signature path is in `AgentAccountNobleTest`; the spending policy in
///      `AgentAccountPolicyTest`. Calls here are USDC transfers, which an unlimited policy lets run.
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
    MockUsdc internal usdc;

    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        _etchHts(HTS_SUCCESS);
        verifier = new MockStepVerifier();
        recorder = new Recorder();
        usdc = new MockUsdc();
        account = new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            address(usdc),
            NO_REGISTRY,
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );
        vm.deal(address(account), 10 * ONE_HBAR);
        usdc.mint(address(account), 10e6);
    }

    /*//////////////////////////////////////////////////////////////
                                EXECUTE
    //////////////////////////////////////////////////////////////*/

    function testExecutesASignedCall() public {
        // ARRANGE
        bytes memory data = _pay(bob, 2e6);
        _sign(0, address(usdc), 0, data);

        // ACT
        vm.expectEmit(true, true, false, true, address(account));
        emit AgentAccount.Executed(0, address(usdc), 0, data);
        vm.prank(relayer);
        bytes memory result = account.execute(address(usdc), 0, data, 0);

        // ASSERT
        assertTrue(abi.decode(result, (bool)), "target's answer not returned");
        assertEq(usdc.balanceOf(bob), 2e6, "bob was not paid");
        assertEq(account.getNonce(), 1, "nonce did not move on");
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
        bytes memory data = _pay(bob, 1e6);
        _sign(0, address(usdc), 0, data);
        account.execute(address(usdc), 0, data, 0);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongNonce.selector, 1, 0));
        account.execute(address(usdc), 0, data, 0);
        assertEq(usdc.balanceOf(bob), 1e6, "paid twice");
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
        AgentAccount twin = new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            address(0),
            NO_REGISTRY,
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );
        vm.deal(address(twin), ONE_HBAR);
        _sign(0, bob, ONE_HBAR, "");

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(AgentAccount.AgentAccount__NotSigned.selector, twin.messageOf(0, bob, ONE_HBAR, ""))
        );
        twin.execute(bob, ONE_HBAR, "", 0);
    }

    function testRevertingCallKeepsTheNonce() public {
        // ARRANGE: more than the account holds
        bytes memory data = _pay(bob, 11e6);
        _sign(0, address(usdc), 0, data);

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__CallFailed.selector,
                abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, address(account), 10e6, 11e6)
            )
        );
        account.execute(address(usdc), 0, data, 0);
        assertEq(account.getNonce(), 0, "nonce used by a failed call");
    }

    function testCallCannotReenterTheAccount() public {
        // ARRANGE: an account whose USDC calls back in from `transfer`, with a second signed call ready
        ReentrantToken token = new ReentrantToken();
        AgentAccount guarded = new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            address(token),
            NO_REGISTRY,
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );
        bytes memory data = _pay(bob, 1e6);
        verifier.markVerified(
            PK, guarded.CTX_EXECUTE(), abi.encodePacked(guarded.messageOf(0, address(token), 0, data))
        );
        verifier.markVerified(
            PK, guarded.CTX_EXECUTE(), abi.encodePacked(guarded.messageOf(1, address(token), 0, data))
        );
        token.arm(abi.encodeCall(AgentAccount.execute, (address(token), 0, data, 1)));

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__CallFailed.selector,
                abi.encodeWithSignature("Error(string)", "re-entry blocked")
            )
        );
        guarded.execute(address(token), 0, data, 0);
        assertEq(guarded.getNonce(), 0, "nonce moved");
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
        AgentAccount linked = new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            USDC,
            NO_REGISTRY,
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );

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
        new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            USDC,
            NO_REGISTRY,
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );
    }

    function testAssociationWithoutHtsReverts() public {
        // ARRANGE
        vm.etch(HTS, "");

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(HederaTokens.HederaTokens__AssociateFailed.selector, int64(-1)));
        new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            USDC,
            NO_REGISTRY,
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );
    }

    function testRejectsBadKeyLength() public {
        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadKeyLength.selector);
        new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            hex"0011",
            address(0),
            NO_REGISTRY,
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );
    }

    function testRejectsZeroVerifier() public {
        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__ZeroAddress.selector);
        new AgentAccount(
            SlhDsaStepVerifier(address(0)),
            PK,
            address(0),
            NO_REGISTRY,
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );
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

    function _pay(address to, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeWithSignature("transfer(address,uint256)", to, amount);
    }

    function _etchHts(int64 code) internal {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(uint64(code))));
    }
}

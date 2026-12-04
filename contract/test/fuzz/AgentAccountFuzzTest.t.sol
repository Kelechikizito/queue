// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockStepVerifier} from "test/utils/AccountMocks.sol";

/// @dev The account's one promise, for any input: only the exact call the key signed runs, once.
contract AgentAccountFuzzTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant BALANCE = 1_000e8;

    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";

    AgentAccount internal account;
    MockStepVerifier internal verifier;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        verifier = new MockStepVerifier();
        account =
            new AgentAccount(SlhDsaStepVerifier(address(verifier)), PK, address(0), IIdentityRegistry(address(0)), "");
        vm.deal(address(account), BALANCE);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFuzzAnyChangeToTheCallIsNotSigned(
        address target,
        uint256 value,
        bytes calldata data,
        address otherTarget,
        uint256 otherValue,
        bytes calldata otherData
    ) public {
        // ARRANGE
        vm.assume(target != otherTarget || value != otherValue || keccak256(data) != keccak256(otherData));
        _sign(0, target, value, data);
        bytes32 sent = account.messageOf(0, otherTarget, otherValue, otherData);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__NotSigned.selector, sent));
        account.execute(otherTarget, otherValue, otherData, 0);
    }

    function testFuzzMessageBindsTheChain(uint64 chainId) public {
        // ARRANGE
        vm.assume(chainId != block.chainid);
        bytes32 here = account.messageOf(0, address(1), 1, "");

        // ACT
        vm.chainId(chainId);

        // ASSERT
        assertTrue(account.messageOf(0, address(1), 1, "") != here, "message ignores the chain");
    }

    function testFuzzOnlyTheNextNonceIsAccepted(uint256 nonce) public {
        // ARRANGE
        vm.assume(nonce != 0);
        _sign(nonce, address(1), 0, "");

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongNonce.selector, 0, nonce));
        account.execute(address(1), 0, "", nonce);
    }

    function testFuzzSignedPaymentArrivesOnceAndExactly(address payable to, uint256 value) public {
        // ARRANGE
        _assumePlainRecipient(to);
        value = bound(value, 0, BALANCE);
        uint256 before = to.balance;
        _sign(0, to, value, "");

        // ACT
        account.execute(to, value, "", 0);

        // ASSERT
        assertEq(to.balance - before, value, "recipient got the wrong amount");
        assertEq(address(account).balance, BALANCE - value, "account paid the wrong amount");
        assertEq(account.getNonce(), 1, "nonce did not move on");
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongNonce.selector, 1, 0));
        account.execute(to, value, "", 0);
    }

    function testFuzz1271SaysYesOnlyForTheSignedHash(bytes32 signed, bytes32 asked) public {
        // ARRANGE
        verifier.markVerified(PK, account.CTX_ERC1271(), abi.encodePacked(signed));

        // ACT
        bytes4 answer = account.isValidSignature(asked, hex"01");

        // ASSERT
        assertEq(answer == bytes4(0x1626ba7e), signed == asked, "ERC-1271 answer does not match what was signed");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _sign(uint256 nonce, address target, uint256 value, bytes memory data) internal {
        verifier.markVerified(
            PK, account.CTX_EXECUTE(), abi.encodePacked(account.messageOf(nonce, target, value, data))
        );
    }

    /// @dev An address that just takes HBAR: no code, not a precompile, not the account or the test itself.
    function _assumePlainRecipient(address to) internal view {
        assumeNotPrecompile(to);
        assumeNotForgeAddress(to);
        vm.assume(to.code.length == 0 && to != address(account) && to != address(0));
    }
}

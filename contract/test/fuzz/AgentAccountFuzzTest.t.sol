// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev The account's one promise, for any input: only the exact call the key signed runs, once.
contract AgentAccountFuzzTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev USDC the account holds: 1,000.
    uint256 internal constant BALANCE = 1_000e6;

    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";

    AgentAccount internal account;
    MockStepVerifier internal verifier;
    MockUsdc internal usdc;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));
        verifier = new MockStepVerifier();
        usdc = new MockUsdc();
        account = new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            address(usdc),
            IIdentityRegistry(address(0)),
            "",
            address(0),
            Policies.unlimited(),
            Policies.noGuardian()
        );
        usdc.mint(address(account), BALANCE);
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

    function testFuzzSignedPaymentArrivesOnceAndExactly(address to, uint256 amount) public {
        // ARRANGE
        vm.assume(to != address(0) && to != address(account));
        amount = bound(amount, 0, BALANCE);
        bytes memory data = abi.encodeWithSignature("transfer(address,uint256)", to, amount);
        _sign(0, address(usdc), 0, data);

        // ACT
        account.execute(address(usdc), 0, data, 0);

        // ASSERT
        assertEq(usdc.balanceOf(to), amount, "recipient got the wrong amount");
        assertEq(usdc.balanceOf(address(account)), BALANCE - amount, "account paid the wrong amount");
        assertEq(account.getNonce(), 1, "nonce did not move on");
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongNonce.selector, 1, 0));
        account.execute(address(usdc), 0, data, 0);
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
}

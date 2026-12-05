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

/// @dev A passkey approval works only from the guardian's key, only for the exact challenge.
contract AgentAccountGuardianFuzzTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";
    uint256 internal constant GUARDIAN_KEY = 0xA11CE;

    AgentAccount internal account;
    MockStepVerifier internal verifier;
    MockUsdc internal usdc;
    bytes internal data;
    uint256 internal id;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    /// @dev One call held: a 40 USDC transfer, over the 25 USDC day.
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
            AgentAccount.Policy({maxChannel: 10e6, dailyLimit: 25e6, maxApproval: 2e6}),
            Passkeys.guardianOf(GUARDIAN_KEY)
        );
        usdc.mint(address(account), 100e6);

        data = abi.encodeCall(IERC20.transfer, (address(0xB0B), 40e6));
        verifier.markVerified(PK, account.CTX_EXECUTE(), abi.encodePacked(account.messageOf(0, address(usdc), 0, data)));
        account.execute(address(usdc), 0, data, 0);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFuzzOnlyTheGuardiansKeyApproves(uint256 key) public {
        // ARRANGE
        key = bound(key, 1, Passkeys.N - 1);
        vm.assume(key != GUARDIAN_KEY);
        WebAuthn.WebAuthnAuth memory auth = Passkeys.sign(key, _approveChallenge());

        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.approve(id, address(usdc), 0, data, auth);
    }

    function testFuzzOnlyTheExactChallengeApproves(bytes32 challenge) public {
        // ARRANGE
        vm.assume(challenge != _approveChallenge());
        WebAuthn.WebAuthnAuth memory auth = Passkeys.sign(GUARDIAN_KEY, challenge);

        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.approve(id, address(usdc), 0, data, auth);
    }

    function testFuzzChallengeBindsTheChain(uint64 chainId) public {
        // ARRANGE
        vm.assume(chainId != block.chainid);
        bytes32 here = _approveChallenge();

        // ACT
        vm.chainId(chainId);

        // ASSERT
        assertTrue(_approveChallenge() != here, "challenge ignores the chain");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _approveChallenge() internal view returns (bytes32) {
        bytes32 subject = keccak256(abi.encode(id, account.callHashOf(address(usdc), 0, data)));
        return account.passkeyChallenge(account.OP_APPROVE(), subject);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev The app's passkey packing (`frontend/lib/passkey/pack.ts`) against the real account: browser-shaped
///      assertions (Chrome's clientDataJSON, a high-s signature the app must lower) from a software P-256 key.
///      Regenerate with `cd frontend && node scripts/writePasskeyFixture.mts`.
contract PasskeyFixtureTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant FIXTURE = "test/fixtures/passkey-browser.json";
    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";

    AgentAccount internal account;
    string internal json;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        json = vm.readFile(FIXTURE);
        vm.chainId(296);
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));

        /// @dev The JS side signed challenges for this exact address and chain.
        address at = vm.parseJsonAddress(json, ".account");
        AgentAccount.Guardian memory guardian = AgentAccount.Guardian({
            x: vm.parseJsonBytes32(json, ".guardianX"), y: vm.parseJsonBytes32(json, ".guardianY")
        });
        deployCodeTo(
            "AgentAccount.sol:AgentAccount",
            abi.encode(
                SlhDsaStepVerifier(address(new MockStepVerifier())),
                PK,
                address(new MockUsdc()),
                IIdentityRegistry(address(0)),
                "",
                address(0),
                Policies.unlimited(),
                guardian
            ),
            at
        );
        account = AgentAccount(payable(at));
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testJsChallengesMatchTheContract() public view {
        // ARRANGE
        AgentAccount.Policy memory policy = _policy();

        // ACT / ASSERT
        assertEq(
            account.passkeyChallenge(account.OP_TIGHTEN(), keccak256(abi.encode(policy))),
            vm.parseJsonBytes32(json, ".tightenChallenge"),
            "tighten challenge differs"
        );
    }

    function testPackedPasskeyTightensThenFreezes() public {
        // ARRANGE
        AgentAccount.Policy memory policy = _policy();

        // ACT
        account.tighten(policy, _auth(".tighten"));
        account.freeze(_auth(".freeze"));

        // ASSERT
        AgentAccount.Policy memory set = account.getPolicy();
        assertEq(set.dailyLimit, policy.dailyLimit, "policy not tightened");
        assertTrue(account.isFrozen(), "not frozen");
        assertEq(account.getGuardianNonce(), 2, "nonce did not move on twice");
    }

    function testPackedSignatureWorksOnce() public {
        // ARRANGE
        WebAuthn.WebAuthnAuth memory auth = _auth(".tighten");
        account.tighten(_policy(), auth);

        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.tighten(_policy(), auth);
    }

    function testHighSFormIsRefused() public {
        // ARRANGE: undo pack.ts's lowering of s; the fixture's tighten signature was made high-s
        WebAuthn.WebAuthnAuth memory auth = _auth(".tighten");
        auth.s = bytes32(0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551 - uint256(auth.s));

        // ACT / ASSERT
        vm.expectRevert(AgentAccount.AgentAccount__BadPasskeySignature.selector);
        account.tighten(_policy(), auth);
    }

    /*//////////////////////////////////////////////////////////////
                               HELPERS
    //////////////////////////////////////////////////////////////*/

    function _policy() internal view returns (AgentAccount.Policy memory) {
        return AgentAccount.Policy({
            maxChannel: uint64(vm.parseJsonUint(json, ".policy.maxChannel")),
            dailyLimit: uint64(vm.parseJsonUint(json, ".policy.dailyLimit")),
            maxApproval: uint64(vm.parseJsonUint(json, ".policy.maxApproval"))
        });
    }

    function _auth(string memory key) internal view returns (WebAuthn.WebAuthnAuth memory) {
        return WebAuthn.WebAuthnAuth({
            r: vm.parseJsonBytes32(json, string.concat(key, ".r")),
            s: vm.parseJsonBytes32(json, string.concat(key, ".s")),
            challengeIndex: vm.parseJsonUint(json, string.concat(key, ".challengeIndex")),
            typeIndex: vm.parseJsonUint(json, string.concat(key, ".typeIndex")),
            authenticatorData: vm.parseJsonBytes(json, string.concat(key, ".authenticatorData")),
            clientDataJSON: vm.parseJsonString(json, string.concat(key, ".clientDataJSON"))
        });
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev ENSIP-28 with a real SLH-DSA consent from our JS code (`agents/src/operator/consent.ts`) and the real step
///      verifier, in the order checkpoint 22 runs it: the account's address is computed first, the consent for that
///      address is checked in steps **before the account exists**, then the factory creates it, and the new account
///      answers ERC-1271 yes. The digest is also rebuilt here from ENSIP-28's published constants.
/// @dev The consent names this test's account address. If `setUp` changes, regenerate with the command
///      `testFixtureIsForThisAccount` prints.
contract ConsentFixtureTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant FIXTURE = "test/fixtures/noble-consent.json";
    uint256 internal constant HEAD = 2_928;
    uint256 internal constant LAYER = 704;
    uint256 internal constant BOND = 1e6;
    bytes4 internal constant ERC1271_YES = 0x1626ba7e;
    bytes4 internal constant ERC1271_NO = 0xffffffff;
    /// @dev `AgentAccount.CTX_ERC1271`; checked against the real account in the creation test.
    bytes internal constant CTX_ERC1271 = "queue/agent-account/erc1271/v1";

    /// @dev ENSIP-28's Consent type hash and Sepolia domain separator, as the spec publishes them.
    bytes32 internal constant CONSENT_TYPEHASH = 0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d;
    bytes32 internal constant SEPOLIA_SEPARATOR = 0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6;

    SlhDsaStepVerifier internal verifier;
    AgentFactory internal factory;
    MockUsdc internal usdc;

    string internal json;
    bytes internal pk;
    address internal operator = makeAddr("aliceOperator");
    address internal predicted;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));
        json = vm.readFile(FIXTURE);
        pk = vm.parseJsonBytes(json, ".pk");

        verifier = new SlhDsaStepVerifier();
        usdc = new MockUsdc();
        factory = new AgentFactory(
            verifier,
            IIdentityRegistry(address(new MockIdentityRegistry())),
            address(usdc),
            makeAddr("escrow"),
            BOND,
            address(this)
        );
        predicted = factory.accountOf(operator, pk, "", Policies.unlimited(), Policies.noGuardian());
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFixtureIsForThisAccount() public view {
        // ACT / ASSERT
        assertEq(
            vm.parseJsonAddress(json, ".account"),
            predicted,
            string.concat(
                "fixture signed for another account; regenerate: cd agents && node src/operator/writeConsentFixture.ts ",
                vm.toString(predicted)
            )
        );
    }

    function testJsDigestIsEnsip28() public view {
        // ARRANGE
        bytes32 structHash = keccak256(
            abi.encode(
                CONSENT_TYPEHASH,
                _namehash("alice", "queue", "eth"),
                uint256(296),
                predicted,
                vm.parseJsonUint(json, ".expiresAt")
            )
        );

        // ACT / ASSERT
        assertEq(
            keccak256(abi.encodePacked(hex"1901", SEPOLIA_SEPARATOR, structHash)),
            vm.parseJsonBytes32(json, ".digest"),
            "JS consent digest is not ENSIP-28's"
        );
    }

    function testConsentCheckedBeforeCreationIsAcceptedByTheNewAccount() public {
        // ARRANGE: no account yet; the consent is checked in steps first
        bytes32 digest = vm.parseJsonBytes32(json, ".digest");
        assertEq(predicted.code.length, 0, "account exists too early");
        assertEq(uint8(_verifyInSteps(digest)), uint8(SlhDsaStepVerifier.Status.Verified), "consent not verified");

        // ACT: the operator creates the account
        AgentAccount account = _create();

        // ASSERT
        assertEq(address(account), predicted, "account not at the predicted address");
        assertEq(account.CTX_ERC1271(), CTX_ERC1271, "the account signs consents under another context");
        assertEq(account.isValidSignature(digest, hex"01"), ERC1271_YES, "the account refuses its own consent");
    }

    function testStoredSignatureIsTheVerifierMessageKey() public view {
        // ACT / ASSERT
        assertEq(
            verifier.messageKey(pk, CTX_ERC1271, abi.encodePacked(vm.parseJsonBytes32(json, ".digest"))),
            vm.parseJsonBytes32(json, ".messageKey"),
            "JS messageKey differs from the verifier's"
        );
    }

    function testWithoutTheStepsTheAccountSaysNo() public {
        // ACT
        AgentAccount account = _create();

        // ASSERT
        assertEq(account.isValidSignature(vm.parseJsonBytes32(json, ".digest"), hex"01"), ERC1271_NO, "unchecked consent accepted");
    }

    function testATamperedConsentIsRejected() public {
        // ARRANGE
        bytes32 digest = vm.parseJsonBytes32(json, ".digest");
        bytes memory sig = vm.parseJsonBytes(json, ".sig");
        sig[7_800] ^= 0x01;

        // ACT
        SlhDsaStepVerifier.Status status = _verifyInSteps(digest, sig);
        AgentAccount account = _create();

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Rejected), "tampered consent verified");
        assertEq(account.isValidSignature(digest, hex"01"), ERC1271_NO, "tampered consent accepted");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _create() internal returns (AgentAccount account) {
        usdc.mint(operator, BOND);
        vm.startPrank(operator);
        usdc.approve(address(factory.I_BOND_MANAGER()), BOND);
        account = factory.create(pk, "", BOND, Policies.unlimited(), Policies.noGuardian());
        vm.stopPrank();
    }

    function _verifyInSteps(bytes32 digest) internal returns (SlhDsaStepVerifier.Status) {
        return _verifyInSteps(digest, vm.parseJsonBytes(json, ".sig"));
    }

    /// @dev What `make consent` has the relayer do: `start`, then `resume` until done.
    function _verifyInSteps(bytes32 digest, bytes memory sig) internal returns (SlhDsaStepVerifier.Status status) {
        uint256[] memory layers = vm.parseJsonUintArray(json, ".layers");
        uint256 cut = HEAD + layers[0] * LAYER;
        bytes32 jobId;
        (jobId, status) = verifier.start(
            pk, abi.encodePacked(digest), CTX_ERC1271, _slice(sig, 0, cut), uint8(layers[0])
        );
        for (uint256 s = 1; s < layers.length && status == SlhDsaStepVerifier.Status.InProgress; ++s) {
            status = verifier.resume(jobId, pk, _slice(sig, cut, layers[s] * LAYER), uint8(layers[s]));
            cut += layers[s] * LAYER;
        }
    }

    function _namehash(string memory a, string memory b, string memory c) internal pure returns (bytes32 node) {
        node = keccak256(abi.encodePacked(node, keccak256(bytes(c))));
        node = keccak256(abi.encodePacked(node, keccak256(bytes(b))));
        node = keccak256(abi.encodePacked(node, keccak256(bytes(a))));
    }

    function _slice(bytes memory data, uint256 from, uint256 length) internal pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; ++i) {
            out[i] = data[from + i];
        }
    }
}

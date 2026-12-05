// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev The whole path with real signatures: our JS code (`agents/src/account/`) built each message and
///      signed it with SLH-DSA, the real step verifier checks it in the planned steps, and the account
///      holds it (HBAR is outside every policy) or executes it (a USDC transfer within policy). Regenerate with `cd agents && node src/account/writeAccountFixture.ts`.
contract AgentAccountNobleTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant FIXTURE = "test/fixtures/noble-account.json";
    uint256 internal constant HEAD = 2_928;
    uint256 internal constant LAYER = 704;

    SlhDsaStepVerifier internal verifier;
    AgentAccount internal account;
    string internal json;
    bytes internal pk;
    bytes internal ctx;
    address internal target;
    address internal bob;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        json = vm.readFile(FIXTURE);
        pk = vm.parseJsonBytes(json, ".pk");
        ctx = vm.parseJsonBytes(json, ".ctx");
        target = vm.parseJsonAddress(json, ".target");
        bob = vm.parseJsonAddress(json, ".bob");

        // `target` is the account's USDC, linked through a stand-in for Hedera's token service.
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));
        vm.etch(target, type(MockUsdc).runtimeCode);

        verifier = new SlhDsaStepVerifier();

        /// @dev The JS side signed for this exact address, so the account must live there.
        address at = vm.parseJsonAddress(json, ".account");
        deployCodeTo(
            "AgentAccount.sol:AgentAccount",
            abi.encode(verifier, pk, target, address(0), "", address(0), Policies.unlimited(), Policies.noGuardian()),
            at
        );
        account = AgentAccount(payable(at));
        vm.deal(at, 5e8);
        MockUsdc(target).mint(at, 10e6);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testJsMessagesMatchMessageOf() public view {
        for (uint256 i; i < 2; ++i) {
            // ARRANGE
            (uint256 nonce, uint256 value, bytes memory data, bytes32 message,,) = _call(i);

            // ACT / ASSERT
            assertEq(account.messageOf(nonce, target, value, data), message, "JS and Solidity messages differ");
        }
    }

    function testSignedHbarTransferIsHeld() public {
        // ARRANGE
        (uint256 nonce, uint256 value, bytes memory data, bytes32 message, bytes memory sig, uint256[] memory layers) =
            _call(0);
        _verifyInSteps(message, sig, layers);

        // ACT
        vm.expectEmit(true, true, false, true, address(account));
        emit AgentAccount.ActionHeld(
            nonce, target, value, data, AgentAccount.Hold.SendsHbar, block.timestamp + account.PENDING_TTL()
        );
        account.execute(target, value, data, nonce);

        // ASSERT
        assertEq(target.balance, 0, "held HBAR moved");
        assertTrue(account.isPending(nonce), "not held");
        assertEq(account.getNonce(), 1, "nonce did not move on");
    }

    function testSignedUsdcTransferExecutes() public {
        // ARRANGE
        testSignedHbarTransferIsHeld();
        (uint256 nonce, uint256 value, bytes memory data, bytes32 message, bytes memory sig, uint256[] memory layers) =
            _call(1);
        _verifyInSteps(message, sig, layers);

        // ACT
        bytes memory result = account.execute(target, value, data, nonce);

        // ASSERT
        assertTrue(abi.decode(result, (bool)), "transfer did not run");
        assertEq(MockUsdc(target).balanceOf(bob), 2e6, "bob was not paid");
        assertEq(account.getNonce(), 2, "nonce did not move on");
    }

    function testTamperedSignatureCannotExecute() public {
        // ARRANGE
        (uint256 nonce, uint256 value, bytes memory data, bytes32 message, bytes memory sig, uint256[] memory layers) =
            _call(0);
        sig[7_800] ^= 0x01;
        SlhDsaStepVerifier.Status status = _verifyInSteps(message, sig, layers);

        // ACT / ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Rejected), "tampered signature verified");
        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__NotSigned.selector, message));
        account.execute(target, value, data, nonce);
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev What the relayer does before `execute`: `start`, then `resume` until done.
    function _verifyInSteps(bytes32 message, bytes memory sig, uint256[] memory layers)
        internal
        returns (SlhDsaStepVerifier.Status status)
    {
        uint256 cut = HEAD + layers[0] * LAYER;
        bytes32 jobId;
        (jobId, status) = verifier.start(pk, abi.encodePacked(message), ctx, _slice(sig, 0, cut), uint8(layers[0]));
        for (uint256 s = 1; s < layers.length; ++s) {
            status = verifier.resume(jobId, pk, _slice(sig, cut, layers[s] * LAYER), uint8(layers[s]));
            cut += layers[s] * LAYER;
        }
    }

    function _call(uint256 i)
        internal
        view
        returns (
            uint256 nonce,
            uint256 value,
            bytes memory data,
            bytes32 message,
            bytes memory sig,
            uint256[] memory layers
        )
    {
        string memory at = string.concat(".calls[", vm.toString(i), "]");
        nonce = vm.parseJsonUint(json, string.concat(at, ".nonce"));
        value = vm.parseJsonUint(json, string.concat(at, ".value"));
        data = vm.parseJsonBytes(json, string.concat(at, ".data"));
        message = vm.parseJsonBytes32(json, string.concat(at, ".message"));
        sig = vm.parseJsonBytes(json, string.concat(at, ".sig"));
        layers = vm.parseJsonUintArray(json, string.concat(at, ".layers"));
    }

    function _slice(bytes memory data, uint256 from, uint256 length) internal pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; ++i) {
            out[i] = data[from + i];
        }
    }
}

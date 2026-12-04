// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {SlhDsaVerifier} from "src/crypto/SlhDsaSha2_128s.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";

/// @dev Signatures made by our JS signer (`@noble/post-quantum`, `agents/src/pq/`), each with the step
///      split the JS planner chose. Regenerate with `cd agents && node src/pq/writeFixtures.ts`.
contract SlhDsaStepVerifierNobleTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant FIXTURES = "test/fixtures/noble-slhdsa.json";
    uint256 internal constant FIXTURE_COUNT = 3;
    uint256 internal constant HEAD = 2_928;
    uint256 internal constant LAYER = 704;

    SlhDsaVerifier internal oneShot;
    string internal json;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        oneShot = new SlhDsaVerifier();
        json = vm.readFile(FIXTURES);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testNobleSignaturesPassTheOneShotVerifier() public view {
        for (uint256 i; i < FIXTURE_COUNT; ++i) {
            // ARRANGE
            (bytes memory pk, bytes memory message, bytes memory ctx, bytes memory sig,) = _fixture(i);

            // ACT / ASSERT
            assertTrue(oneShot.verify(pk, message, ctx, sig), "one-shot verifier rejects a noble signature");
        }
    }

    function testNobleSignaturesVerifyWithTheJsPlan() public {
        for (uint256 i; i < FIXTURE_COUNT; ++i) {
            // ARRANGE
            (bytes memory pk, bytes memory message, bytes memory ctx, bytes memory sig, uint256[] memory layers) =
                _fixture(i);
            SlhDsaStepVerifier steps = new SlhDsaStepVerifier();

            // ACT
            uint256 cut = HEAD + layers[0] * LAYER;
            (bytes32 jobId, SlhDsaStepVerifier.Status status) =
                steps.start(pk, message, ctx, _slice(sig, 0, cut), uint8(layers[0]));
            for (uint256 s = 1; s < layers.length; ++s) {
                status = steps.resume(jobId, pk, _slice(sig, cut, layers[s] * LAYER), uint8(layers[s]));
                cut += layers[s] * LAYER;
            }

            // ASSERT
            assertEq(cut, sig.length, "plan does not cover the signature");
            assertEq(
                uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "step verifier rejects a noble signature"
            );
            assertTrue(steps.isVerified(pk, ctx, message), "not recorded");
        }
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _fixture(uint256 i)
        internal
        view
        returns (bytes memory pk, bytes memory message, bytes memory ctx, bytes memory sig, uint256[] memory layers)
    {
        string memory at = string.concat(".fixtures[", vm.toString(i), "]");
        pk = vm.parseJsonBytes(json, string.concat(at, ".pk"));
        message = vm.parseJsonBytes(json, string.concat(at, ".message"));
        ctx = vm.parseJsonBytes(json, string.concat(at, ".ctx"));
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

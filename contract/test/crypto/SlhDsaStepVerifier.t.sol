// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {SlhDsaVerifier} from "src/crypto/SlhDsaSha2_128s.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {Vector, Vectors} from "test/crypto/Vectors.sol";

/// @dev The original one-transaction verifier is the reference: whatever it says about a signature,
///      the step verifier must say too, however the layers are split.
contract SlhDsaStepVerifierTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant HEAD = 2_928;
    uint256 internal constant LAYER = 704;

    /// @dev Inside the FORS part, and inside the last layer.
    uint256 internal constant FORS_BYTE = 1_000;
    uint256 internal constant LAST_LAYER_BYTE = 7_800;

    SlhDsaVerifier internal oneShot;
    SlhDsaStepVerifier internal steps;
    Vector internal vector;

    address internal relayer = makeAddr("relayer");
    address internal stranger = makeAddr("stranger");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        oneShot = new SlhDsaVerifier();
        steps = new SlhDsaStepVerifier();
        vector = Vectors.get(0);
    }

    /*//////////////////////////////////////////////////////////////
                             VALID SIGNATURES
    //////////////////////////////////////////////////////////////*/

    function testOneStepVerifies() public {
        // ACT
        SlhDsaStepVerifier.Status status = _run(vector.sig, _split(7, 0, 0));

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "not verified");
        assertTrue(steps.isVerified(vector.pk, vector.ctx, vector.message), "not recorded");
    }

    function testTwoStepsVerify() public {
        // ACT
        SlhDsaStepVerifier.Status status = _run(vector.sig, _split(3, 4, 0));

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "not verified");
        assertTrue(steps.isVerified(vector.pk, vector.ctx, vector.message), "not recorded");
    }

    function testThreeStepsVerify() public {
        // ACT
        SlhDsaStepVerifier.Status status = _run(vector.sig, _split(2, 2, 3));

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "not verified");
    }

    /// @dev `start` with zero layers does only the message hash and FORS, the smallest first step.
    function testStartWithForsOnly() public {
        // ACT
        SlhDsaStepVerifier.Status status = _run(vector.sig, _split(0, 7, 0));

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "not verified");
    }

    function testEveryVectorMatchesTheReference() public {
        for (uint256 i; i < Vectors.COUNT; ++i) {
            // ARRANGE
            Vector memory v = Vectors.get(i);
            SlhDsaStepVerifier fresh = new SlhDsaStepVerifier();

            // ACT
            vm.prank(relayer);
            (bytes32 jobId,) = fresh.start(v.pk, v.message, v.ctx, _slice(v.sig, 0, HEAD + 3 * LAYER), 3);
            vm.prank(relayer);
            SlhDsaStepVerifier.Status status = fresh.resume(jobId, v.pk, _slice(v.sig, HEAD + 3 * LAYER, 4 * LAYER), 4);

            // ASSERT
            assertTrue(oneShot.verify(v.pk, v.message, v.ctx, v.sig), "reference rejects a vector");
            assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "step verifier disagrees");
        }
    }

    /*//////////////////////////////////////////////////////////////
                            BAD SIGNATURES
    //////////////////////////////////////////////////////////////*/

    function testFlippedForsByteIsRejected() public {
        // ARRANGE
        bytes memory bad = bytes.concat(vector.sig);
        bad[FORS_BYTE] ^= 0x01;

        // ACT
        SlhDsaStepVerifier.Status status = _run(bad, _split(3, 4, 0));

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Rejected), "tampered FORS accepted");
        assertFalse(steps.isVerified(vector.pk, vector.ctx, vector.message), "recorded anyway");
    }

    function testFlippedLastLayerByteIsRejected() public {
        // ARRANGE
        bytes memory bad = bytes.concat(vector.sig);
        bad[LAST_LAYER_BYTE] ^= 0x01;

        // ACT
        SlhDsaStepVerifier.Status status = _run(bad, _split(3, 4, 0));

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Rejected), "tampered layer accepted");
    }

    function testWrongMessageIsRejected() public {
        // ACT
        vm.prank(relayer);
        (, SlhDsaStepVerifier.Status status) =
            steps.start(vector.pk, bytes("not the signed message"), vector.ctx, vector.sig, 7);

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Rejected), "wrong message accepted");
    }

    /// @dev Any flipped byte anywhere: the step verifier and the reference must give the same answer.
    function testFuzzFlipMatchesTheReference(uint16 position, uint8 mask, uint8 firstLayers) public {
        // ARRANGE
        position = uint16(bound(position, 0, 7_855));
        mask = uint8(bound(mask, 1, 255));
        firstLayers = uint8(bound(firstLayers, 0, 6));
        bytes memory bad = bytes.concat(vector.sig);
        bad[position] ^= bytes1(mask);

        // ACT
        SlhDsaStepVerifier.Status status = _run(bad, _split(firstLayers, 7 - firstLayers, 0));

        // ASSERT
        bool expected = oneShot.verify(vector.pk, vector.message, vector.ctx, bad);
        assertEq(status == SlhDsaStepVerifier.Status.Verified, expected, "differs from the reference");
    }

    /*//////////////////////////////////////////////////////////////
                               JOB RULES
    //////////////////////////////////////////////////////////////*/

    function testUnfinishedJobIsNotVerified() public {
        // ACT
        vm.prank(relayer);
        (bytes32 jobId, SlhDsaStepVerifier.Status status) =
            steps.start(vector.pk, vector.message, vector.ctx, _slice(vector.sig, 0, HEAD + 3 * LAYER), 3);

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.InProgress), "should be in progress");
        assertEq(steps.nextLayerOf(jobId), 3, "wrong next layer");
        assertFalse(steps.isVerified(vector.pk, vector.ctx, vector.message), "verified too early");
    }

    /// @dev Jobs are keyed by sender, so a stranger can't push someone else's job forward or spoil it.
    function testStrangerCannotResumeAJob() public {
        // ARRANGE
        vm.prank(relayer);
        (bytes32 jobId,) = steps.start(vector.pk, vector.message, vector.ctx, _slice(vector.sig, 0, HEAD), 0);

        // ACT / ASSERT
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(SlhDsaStepVerifier.SlhDsaStepVerifier__NoSuchJob.selector, jobId));
        steps.resume(jobId, vector.pk, _slice(vector.sig, HEAD, 7 * LAYER), 7);
    }

    function testResumeWithWrongKeyReverts() public {
        // ARRANGE
        vm.prank(relayer);
        (bytes32 jobId,) = steps.start(vector.pk, vector.message, vector.ctx, _slice(vector.sig, 0, HEAD), 0);
        bytes memory otherPk = bytes.concat(vector.pk);
        otherPk[0] ^= 0x01;

        // ACT / ASSERT
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(SlhDsaStepVerifier.SlhDsaStepVerifier__NoSuchJob.selector, jobId));
        steps.resume(jobId, otherPk, _slice(vector.sig, HEAD, 7 * LAYER), 7);
    }

    function testFinishedJobCannotBeResumed() public {
        // ARRANGE
        vm.prank(relayer);
        (bytes32 jobId,) = steps.start(vector.pk, vector.message, vector.ctx, vector.sig, 7);

        // ACT / ASSERT
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(SlhDsaStepVerifier.SlhDsaStepVerifier__NoSuchJob.selector, jobId));
        steps.resume(jobId, vector.pk, _slice(vector.sig, HEAD, LAYER), 1);
    }

    function testResumePastLayerSevenReverts() public {
        // ARRANGE
        vm.prank(relayer);
        (bytes32 jobId,) =
            steps.start(vector.pk, vector.message, vector.ctx, _slice(vector.sig, 0, HEAD + 3 * LAYER), 3);

        // ACT / ASSERT
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(SlhDsaStepVerifier.SlhDsaStepVerifier__TooManyLayers.selector, 3, 5));
        steps.resume(jobId, vector.pk, new bytes(5 * LAYER), 5);
    }

    function testResumeWithNoLayersReverts() public {
        // ARRANGE
        vm.prank(relayer);
        (bytes32 jobId,) = steps.start(vector.pk, vector.message, vector.ctx, _slice(vector.sig, 0, HEAD), 0);

        // ACT / ASSERT
        vm.prank(relayer);
        vm.expectRevert(SlhDsaStepVerifier.SlhDsaStepVerifier__NoLayers.selector);
        steps.resume(jobId, vector.pk, "", 0);
    }

    function testStartWithWrongChunkLengthReverts() public {
        // ARRANGE
        bytes memory head = _slice(vector.sig, 0, HEAD + 2 * LAYER);

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                SlhDsaStepVerifier.SlhDsaStepVerifier__BadChunkLength.selector, HEAD + 3 * LAYER, head.length
            )
        );
        steps.start(vector.pk, vector.message, vector.ctx, head, 3);
    }

    function testStartWithShortKeyReverts() public {
        // ACT / ASSERT
        vm.expectRevert(SlhDsaStepVerifier.SlhDsaStepVerifier__BadKeyLength.selector);
        steps.start(new bytes(31), vector.message, vector.ctx, vector.sig, 7);
    }

    function testStartWithLongContextReverts() public {
        // ACT / ASSERT
        vm.expectRevert(SlhDsaStepVerifier.SlhDsaStepVerifier__ContextTooLong.selector);
        steps.start(vector.pk, vector.message, new bytes(256), vector.sig, 7);
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev Layers per step, in order. A zero ends the list (except as the first step).
    function _split(uint256 a, uint256 b, uint256 c) internal pure returns (uint256[3] memory) {
        return [a, b, c];
    }

    /// @dev Runs a whole check as the relayer, step by step, and returns the final status.
    function _run(bytes memory sig, uint256[3] memory split) internal returns (SlhDsaStepVerifier.Status status) {
        uint256 off = HEAD + split[0] * LAYER;
        vm.prank(relayer);
        bytes32 jobId;
        (jobId, status) = steps.start(vector.pk, vector.message, vector.ctx, _slice(sig, 0, off), uint8(split[0]));

        for (uint256 i = 1; i < 3 && split[i] > 0; ++i) {
            vm.prank(relayer);
            status = steps.resume(jobId, vector.pk, _slice(sig, off, split[i] * LAYER), uint8(split[i]));
            off += split[i] * LAYER;
        }
    }

    function _slice(bytes memory data, uint256 from, uint256 length) internal pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; ++i) {
            out[i] = data[from + i];
        }
    }
}

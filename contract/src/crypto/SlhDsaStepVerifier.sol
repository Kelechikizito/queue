// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/**
 * @title SlhDsaStepVerifier
 * @author Kelechi Kizito Ugwu
 * @notice Verifies an SLH-DSA-SHA2-128s signature (FIPS 205) across several transactions, then
 *         records the signed message as verified.
 * @dev Hedera caps the SHA-256 work one transaction may do at about 4,000 blocks, and a full check
 *      takes 4,000 to 7,900 depending on the message. So the check runs in steps: `start` hashes the
 *      message and the FORS part plus a few hypertree layers, `resume` does more layers, and the
 *      step that reaches layer 7 compares the result with the public key's root.
 * @dev A step only continues work this contract did itself, so faking a step means forging the
 *      signature. Jobs are keyed by the sender, so nobody can overwrite someone else's job.
 * @dev The hash code is copied from `SlhDsaSha2_128s.sol` (Quantum Smart Wallet, MIT, commit
 *      `868d1d1`). Only the split into `start` and `resume` is new.
 */
contract SlhDsaStepVerifier {
    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error SlhDsaStepVerifier__BadKeyLength();
    error SlhDsaStepVerifier__ContextTooLong();
    /// @dev The signature piece does not match the number of layers asked for.
    error SlhDsaStepVerifier__BadChunkLength(uint256 expected, uint256 actual);
    error SlhDsaStepVerifier__TooManyLayers(uint256 nextLayer, uint256 layers);
    error SlhDsaStepVerifier__NoLayers();
    /// @dev No job under this id for this sender and key: never started, already finished, or wrong key.
    error SlhDsaStepVerifier__NoSuchJob(bytes32 jobId);

    /*//////////////////////////////////////////////////////////////
                           TYPE DECLARATIONS
    //////////////////////////////////////////////////////////////*/

    enum Status {
        InProgress,
        Verified,
        Rejected
    }

    /// @dev A check that has been started but not finished.
    struct Job {
        uint256 digest;
        bytes16 node;
        uint8 nextLayer;
        bytes32 messageKey;
    }

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 public constant PK_BYTES = 32;
    uint256 public constant SIG_BYTES = 7_856;
    uint256 public constant LAYERS = 7;

    /// @dev R (16 bytes) plus the FORS part (14 trees x 13 nodes x 16 bytes).
    uint256 public constant HEAD_BYTES = 2_928;

    /// @dev One hypertree layer: 35 WOTS chains plus 9 auth-path nodes, 16 bytes each.
    uint256 public constant LAYER_BYTES = 704;

    uint256 private constant MAX_CONTEXT = 255;

    mapping(bytes32 jobId => Job job) private s_jobs;

    /// @dev Keyed by `messageKey(pk, ctx, message)`.
    mapping(bytes32 messageKey => bool verified) private s_verified;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event Stepped(bytes32 indexed jobId, uint8 nextLayer);
    event Verified(bytes32 indexed messageKey, bytes32 indexed jobId);
    event Rejected(bytes32 indexed messageKey, bytes32 indexed jobId);

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Starts a check: hashes the message, then runs the FORS part and the first `layers` layers.
    /// @param head The first `HEAD_BYTES + layers * LAYER_BYTES` bytes of the signature.
    /// @param layers Hypertree layers to run now, 0 to 7. Pick them so the step fits Hedera's SHA-256 cap.
    function start(bytes calldata pk, bytes calldata message, bytes calldata ctx, bytes calldata head, uint8 layers)
        external
        returns (bytes32 jobId, Status status)
    {
        if (pk.length != PK_BYTES) {
            revert SlhDsaStepVerifier__BadKeyLength();
        }
        if (ctx.length > MAX_CONTEXT) {
            revert SlhDsaStepVerifier__ContextTooLong();
        }
        if (layers > LAYERS) {
            revert SlhDsaStepVerifier__TooManyLayers(0, layers);
        }
        uint256 expected = HEAD_BYTES + uint256(layers) * LAYER_BYTES;
        if (head.length != expected) {
            revert SlhDsaStepVerifier__BadChunkLength(expected, head.length);
        }

        bytes16 pkSeed = bytes16(pk[0:16]);
        uint256 digest = _digest(bytes16(head[0:16]), pkSeed, bytes16(pk[16:32]), ctx, message);
        bytes16 node = _walk(head, true, pkSeed, digest, bytes16(0), 0, layers);

        jobId = jobIdOf(msg.sender, pk, digest);
        Job memory job = Job({digest: digest, node: node, nextLayer: layers, messageKey: messageKey(pk, ctx, message)});
        status = _settle(jobId, job, bytes16(pk[16:32]));
    }

    /// @notice Continues a started check with the next `layers` layers.
    /// @param chunk The signature bytes for those layers, `layers * LAYER_BYTES` long.
    function resume(bytes32 jobId, bytes calldata pk, bytes calldata chunk, uint8 layers)
        external
        returns (Status status)
    {
        Job memory job = s_jobs[jobId];
        if (pk.length != PK_BYTES || jobIdOf(msg.sender, pk, job.digest) != jobId) {
            revert SlhDsaStepVerifier__NoSuchJob(jobId);
        }
        if (layers == 0) {
            revert SlhDsaStepVerifier__NoLayers();
        }
        if (uint256(job.nextLayer) + layers > LAYERS) {
            revert SlhDsaStepVerifier__TooManyLayers(job.nextLayer, layers);
        }
        uint256 expected = uint256(layers) * LAYER_BYTES;
        if (chunk.length != expected) {
            revert SlhDsaStepVerifier__BadChunkLength(expected, chunk.length);
        }

        job.node = _walk(chunk, false, bytes16(pk[0:16]), job.digest, job.node, job.nextLayer, layers);
        job.nextLayer += layers;
        status = _settle(jobId, job, bytes16(pk[16:32]));
    }

    /*//////////////////////////////////////////////////////////////
                             VIEW FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice True once a valid signature by `pk` over `message` with `ctx` has been fully checked.
    function isVerified(bytes calldata pk, bytes calldata ctx, bytes calldata message) external view returns (bool) {
        return s_verified[messageKey(pk, ctx, message)];
    }

    /// @notice The layer the job's next step starts at. 0 for a job that doesn't exist.
    function nextLayerOf(bytes32 jobId) external view returns (uint8) {
        return s_jobs[jobId].nextLayer;
    }

    /// @dev `abi.encode`, not `encodePacked`: three variable-length inputs must not be able to collide.
    function messageKey(bytes calldata pk, bytes calldata ctx, bytes calldata message) public pure returns (bytes32) {
        return keccak256(abi.encode(pk, ctx, message));
    }

    /// @dev The digest already binds R, the key and the message, so it names one signature.
    function jobIdOf(address sender, bytes calldata pk, uint256 digest) public pure returns (bytes32) {
        return keccak256(abi.encode(sender, pk, digest));
    }

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev Saves an unfinished job, or finishes it: compares with the root and records the answer.
    function _settle(bytes32 jobId, Job memory job, bytes16 pkRoot) private returns (Status status) {
        if (job.nextLayer < LAYERS) {
            s_jobs[jobId] = job;
            emit Stepped(jobId, job.nextLayer);
            return Status.InProgress;
        }

        delete s_jobs[jobId];
        if (job.node == pkRoot) {
            s_verified[job.messageKey] = true;
            emit Verified(job.messageKey, jobId);
            return Status.Verified;
        }
        emit Rejected(job.messageKey, jobId);
        return Status.Rejected;
    }

    /// @dev FIPS 205 H_msg: MGF1-SHA-256(R || PK.seed || SHA-256(R || PK.seed || PK.root || M'), 30),
    ///      where M' = 0 || len(ctx) || ctx || message. Same as `SlhDsaSha2_128s.verify`.
    function _digest(bytes16 r, bytes16 pkSeed, bytes16 pkRoot, bytes calldata ctx, bytes calldata message)
        private
        pure
        returns (uint256)
    {
        // FIPS 205 framing: the length byte keeps ctx and message apart. `ctx` is at most 255 bytes.
        // forge-lint: disable-next-line(unsafe-typecast,encode-packed-collision)
        bytes memory framed = abi.encodePacked(uint8(0), uint8(ctx.length), ctx, message);
        bytes32 inner = sha256(abi.encodePacked(r, pkSeed, pkRoot, framed));
        return uint256(sha256(abi.encodePacked(r, pkSeed, inner, uint32(0))));
    }

    /// @dev Runs the FORS part (if `withFors`) and then hypertree layers `fromLayer` to
    ///      `fromLayer + count - 1`. The Yul helpers are copied unchanged from `SlhDsaSha2_128s`.
    /// @param chunk With FORS: R || FORS || layers. Without: the layers only.
    /// @param node The previous layer's result. Ignored when `withFors`.
    function _walk(
        bytes calldata chunk,
        bool withFors,
        bytes16 pkSeed,
        uint256 digest,
        bytes16 node,
        uint256 fromLayer,
        uint256 count
    ) private view returns (bytes16 out) {
        assembly ("memory-safe") {
            // ---- helpers (copied unchanged) ----------------------------------
            function th(b, len) -> v {
                if iszero(staticcall(gas(), 0x02, b, len, 0x00, 0x20)) { revert(0, 0) }
                v := and(mload(0x00), shl(128, not(0)))
            }
            function blk(p) -> v { v := and(calldataload(p), shl(128, not(0))) }
            function set32(p, x) {
                mstore8(p, shr(24, x))
                mstore8(add(p, 1), shr(16, x))
                mstore8(add(p, 2), shr(8, x))
                mstore8(add(p, 3), x)
            }
            function setTree(b, t) {
                for { let k := 0 } lt(k, 8) { k := add(k, 1) } {
                    mstore8(add(b, add(65, k)), shr(mul(8, sub(7, k)), t))
                }
            }
            function setTypeClear(b, ty) {
                mstore8(add(b, 73), ty)
                set32(add(b, 74), 0)
                set32(add(b, 78), 0)
                set32(add(b, 82), 0)
            }
            function node2(b, bit, cur, sib) -> v {
                switch bit
                case 0 {
                    mstore(add(b, 86), cur)
                    mstore(add(b, 102), sib)
                }
                default {
                    mstore(add(b, 86), sib)
                    mstore(add(b, 102), cur)
                }
                v := th(b, 118)
            }
            function forsPk(b, big, off, md_, leaf_) -> pk {
                setTypeClear(b, 3) // FORS_TREE
                set32(add(b, 74), leaf_)
                for { let i := 0 } lt(i, 14) { i := add(i, 1) } {
                    let idx := and(shr(sub(156, mul(12, i)), md_), 0xfff)
                    let o := add(off, mul(i, 208))
                    set32(add(b, 78), 0)
                    set32(add(b, 82), add(shl(12, i), idx))
                    mstore(add(b, 86), blk(o))
                    let n := th(b, 102)
                    for { let j := 0 } lt(j, 12) { j := add(j, 1) } {
                        let j1 := add(j, 1)
                        set32(add(b, 78), j1)
                        set32(add(b, 82), add(shl(sub(11, j), i), shr(j1, idx)))
                        n := node2(b, and(shr(j, idx), 1), n, blk(add(o, mul(j1, 16))))
                    }
                    mstore(add(big, add(86, mul(i, 16))), n)
                }
                setTypeClear(b, 4) // FORS_ROOTS
                set32(add(b, 74), leaf_)
                mcopy(big, b, 86)
                pk := th(big, 310)
            }
            function xmssPk(b, big, off, leaf_, msg_) -> n {
                setTypeClear(b, 0) // WOTS_HASH
                set32(add(b, 74), leaf_)
                let csum := 0
                for { let i := 0 } lt(i, 35) { i := add(i, 1) } {
                    let dgt
                    switch lt(i, 32)
                    case 1 {
                        dgt := and(shr(sub(252, mul(4, i)), msg_), 15)
                        csum := add(csum, sub(15, dgt))
                    }
                    default { dgt := and(shr(sub(12, mul(4, sub(i, 32))), shl(4, csum)), 15) }
                    set32(add(b, 78), i)
                    let v := blk(add(off, mul(i, 16)))
                    for { let j := dgt } lt(j, 15) { j := add(j, 1) } {
                        set32(add(b, 82), j)
                        mstore(add(b, 86), v)
                        v := th(b, 102)
                    }
                    mstore(add(big, add(86, mul(i, 16))), v)
                }
                setTypeClear(b, 1) // WOTS_PK
                set32(add(b, 74), leaf_)
                mcopy(big, b, 86)
                n := th(big, 646)
                setTypeClear(b, 2) // TREE
                for { let j := 0 } lt(j, 9) { j := add(j, 1) } {
                    let j1 := add(j, 1)
                    set32(add(b, 78), j1)
                    set32(add(b, 82), shr(j1, leaf_))
                    n := node2(b, and(shr(j, leaf_), 1), n, blk(add(off, mul(add(35, j), 16))))
                }
            }

            // ---- the split: FORS if asked, then layers [fromLayer, fromLayer + count) ----
            let md := shr(88, digest)
            let tree := and(shr(32, digest), sub(shl(54, 1), 1))
            let leaf := and(shr(16, digest), 511)
            let b := mload(0x40)
            let big := add(b, 160)
            mstore(0x40, add(big, 672))
            mstore(b, pkSeed)
            mstore(add(b, 32), 0)
            mstore(add(b, 64), 0)

            let off := chunk.offset
            out := node
            if withFors {
                mstore8(add(b, 64), 0)
                setTree(b, tree)
                out := forsPk(b, big, add(off, 16), md, leaf)
                off := add(off, 2928)
            }

            // Layer L uses the tree/leaf indices after L shifts of 9 bits.
            for { let l := 0 } lt(l, fromLayer) { l := add(l, 1) } {
                leaf := and(tree, 511)
                tree := shr(9, tree)
            }
            for { let layer := fromLayer } lt(layer, add(fromLayer, count)) { layer := add(layer, 1) } {
                if gt(layer, fromLayer) {
                    leaf := and(tree, 511)
                    tree := shr(9, tree)
                }
                mstore8(add(b, 64), layer)
                setTree(b, tree)
                out := xmssPk(b, big, off, leaf, out)
                off := add(off, 704)
            }
        }
    }
}

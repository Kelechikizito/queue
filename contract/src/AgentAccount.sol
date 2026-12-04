// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";

/**
 * @title AgentAccount
 * @author Kelechi Kizito Ugwu
 * @notice An agent's wallet on Hedera. It acts only on what its SLH-DSA (post-quantum) key signed,
 *         so no ordinary ECDSA key can move its money.
 * @dev A full SLH-DSA check does not fit in one Hedera transaction, so this contract never checks a
 *      signature itself. The relayer first runs the check in steps on `SlhDsaStepVerifier`, then calls
 *      `execute`, which rebuilds the signed message from its own inputs and asks the verifier one
 *      question: did this key sign this message?
 * @dev The message pins the chain, this account, the nonce and the whole call, so a signature works
 *      once, here, for exactly that call. Anyone may send it; nobody can change it.
 * @dev Two contexts keep the two kinds of signature apart: `CTX_EXECUTE` for calls and `CTX_ERC1271`
 *      for ERC-1271 approvals (ENSIP-28 consent). One can never be replayed as the other.
 */
contract AgentAccount is IERC1271, ReentrancyGuard {
    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error AgentAccount__ZeroAddress();
    error AgentAccount__BadKeyLength();
    /// @dev The HTS precompile did not answer SUCCESS (22) when linking the token.
    error AgentAccount__AssociateFailed(int64 code);
    error AgentAccount__WrongNonce(uint256 expected, uint256 given);
    /// @dev The verifier has no record of this key signing this message under `CTX_EXECUTE`.
    error AgentAccount__NotSigned(bytes32 message);
    error AgentAccount__CallFailed(bytes reason);

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes public constant CTX_EXECUTE = "queue/agent-account/execute/v1";
    bytes public constant CTX_ERC1271 = "queue/agent-account/erc1271/v1";

    uint256 private constant PK_BYTES = 32;

    /// @dev Hedera Token Service precompile, and its SUCCESS response code.
    address private constant HTS = address(0x167);
    int64 private constant HTS_SUCCESS = 22;

    bytes4 private constant ERC1271_NO = 0xffffffff;

    /// @dev Where signatures are checked, in steps, before this account acts on them.
    SlhDsaStepVerifier public immutable I_VERIFIER;

    /// @dev The 32-byte public key in two halves, since an immutable cannot be `bytes`.
    bytes16 public immutable I_PK_SEED;
    bytes16 public immutable I_PK_ROOT;

    /// @dev The only nonce `execute` accepts next. Goes up by one per executed call.
    uint256 private s_nonce;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event Executed(uint256 indexed nonce, address indexed target, uint256 value, bytes data);

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    /// @param verifier The step verifier the relayer runs signatures through.
    /// @param pk The agent's SLH-DSA-SHA2-128s public key: PK.seed then PK.root, 16 bytes each.
    /// @param usdc Token to link through HTS so this account can hold it. `address(0)` skips it.
    /// @dev On Hedera an account must associate a token before it can receive it.
    constructor(SlhDsaStepVerifier verifier, bytes memory pk, address usdc) {
        if (address(verifier) == address(0)) revert AgentAccount__ZeroAddress();
        if (pk.length != PK_BYTES) revert AgentAccount__BadKeyLength();

        I_VERIFIER = verifier;
        I_PK_SEED = bytes16(_word(pk, 0));
        I_PK_ROOT = bytes16(_word(pk, 16));

        if (usdc != address(0)) _associate(usdc);
    }

    /// @dev HBAR in. On Hedera `msg.value` is in tinybars (8 decimals).
    receive() external payable {}

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Makes a call this account's PQ key signed.
    /// @dev Open to anyone: the relayer only carries it. Checks, effects (nonce, event), then the call, so a
    ///      call back into this account finds the nonce already used.
    /// @return result What the target returned.
    function execute(address target, uint256 value, bytes calldata data, uint256 nonce)
        external
        nonReentrant
        returns (bytes memory result)
    {
        uint256 expected = s_nonce;
        if (nonce != expected) revert AgentAccount__WrongNonce(expected, nonce);

        bytes32 message = messageOf(nonce, target, value, data);
        if (!I_VERIFIER.isVerified(publicKey(), CTX_EXECUTE, abi.encodePacked(message))) {
            revert AgentAccount__NotSigned(message);
        }

        s_nonce = expected + 1;
        emit Executed(nonce, target, value, data);

        bool ok;
        (ok, result) = target.call{value: value}(data);
        if (!ok) revert AgentAccount__CallFailed(result);
    }

    /// @notice ERC-1271: yes if this account's PQ key signed `hash` under `CTX_ERC1271`.
    /// @dev The signature argument is ignored: the real signature was already checked in steps.
    function isValidSignature(bytes32 hash, bytes calldata) external view returns (bytes4) {
        return I_VERIFIER.isVerified(publicKey(), CTX_ERC1271, abi.encodePacked(hash))
            ? IERC1271.isValidSignature.selector
            : ERC1271_NO;
    }

    function getNonce() external view returns (uint256) {
        return s_nonce;
    }

    /// @notice The message the PQ key must sign, under `CTX_EXECUTE`, for this call.
    function messageOf(uint256 nonce, address target, uint256 value, bytes calldata data)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), nonce, target, value, keccak256(data)));
    }

    function publicKey() public view returns (bytes memory) {
        return abi.encodePacked(I_PK_SEED, I_PK_ROOT);
    }

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    function _associate(address token) private {
        (bool ok, bytes memory result) =
            HTS.call(abi.encodeWithSignature("associateToken(address,address)", address(this), token));
        int64 code = ok && result.length == 32 ? abi.decode(result, (int64)) : int64(-1);
        if (code != HTS_SUCCESS) revert AgentAccount__AssociateFailed(code);
    }

    /// @dev 32 bytes of `data` starting at `offset`.
    function _word(bytes memory data, uint256 offset) private pure returns (bytes32 word) {
        assembly {
            word := mload(add(add(data, 0x20), offset))
        }
    }
}

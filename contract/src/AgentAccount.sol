// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {P256} from "@openzeppelin/contracts/utils/cryptography/P256.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {HederaTokens} from "src/hedera/HederaTokens.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";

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
 * @dev Registers itself in ERC-8004 from its constructor, so the account owns its agent entry and is its
 *      `agentWallet`. Mid-constructor it has no code, so the registry's `_safeMint` does not ask it to
 *      accept the NFT.
 * @dev A spending policy bounds what even a correctly signed call can do, in case the agent's key or the
 *      agent itself goes wrong. A signed call runs only if the policy knows it and it fits: a USDC transfer
 *      within the daily limit, a channel within the channel cap and the daily limit, a capped approval,
 *      closing or timing out a channel, updating the ERC-8004 file, tightening the policy. Anything else
 *      (an unknown contract, HBAR, a bigger channel, loosening the policy) is held as a pending action for
 *      24 hours. The signature is spent either way, so a held call can never be replayed.
 * @dev Price per call is not on-chain: vouchers are signed off-chain, and the channel cap bounds what any
 *      voucher can ever claim. The buyer client checks the price before it signs.
 * @dev A human's passkey (the guardian, a P-256 key) handles the exceptions: it approves or rejects a held call,
 *      freezes the agent, or tightens a limit. P-256 is not quantum-safe, so a passkey never moves money alone:
 *      it can only approve a call the PQ key already signed. Loosening a limit, unfreezing and changing the
 *      guardian are signed calls that are always held, so they need the PQ key and the passkey together.
 *      Without a guardian, held calls can only expire or be cancelled.
 */
contract AgentAccount is IERC1271, ReentrancyGuard {
    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error AgentAccount__ZeroAddress();
    error AgentAccount__BadKeyLength();
    error AgentAccount__WrongNonce(uint256 expected, uint256 given);
    /// @dev The verifier has no record of this key signing this message under `CTX_EXECUTE`.
    error AgentAccount__NotSigned(bytes32 message);
    error AgentAccount__CallFailed(bytes reason);
    /// @dev `setPolicy` and `cancel` are only for signed calls this account makes to itself.
    error AgentAccount__NotSelf();
    error AgentAccount__NotPending(uint256 id);
    error AgentAccount__Expired(uint256 id);
    /// @dev The call sent with `approve` is not the one that was held.
    error AgentAccount__WrongCall(uint256 id);
    error AgentAccount__NoGuardian();
    error AgentAccount__BadGuardianKey();
    error AgentAccount__BadPasskeySignature();
    error AgentAccount__NotTighter();

    /*//////////////////////////////////////////////////////////////
                           TYPE DECLARATIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev All amounts in USDC units (6 decimals). One storage slot.
    struct Policy {
        /// @dev The most one channel may lock up.
        uint64 maxChannel;
        /// @dev The most USDC that may leave per day (UTC), through transfers and channel deposits together.
        uint64 dailyLimit;
        /// @dev The most any spender other than the escrow may be approved for.
        uint64 maxApproval;
    }

    /// @dev Why a signed call was held instead of run. `None` means it is within policy.
    enum Hold {
        None,
        UnknownCall,
        SendsHbar,
        OverChannelCap,
        OverDailyLimit,
        OverApprovalCap,
        LoosensPolicy,
        Frozen,
        ChangesGuardian
    }

    /// @dev A passkey's P-256 public key. Both zero: no guardian.
    struct Guardian {
        bytes32 x;
        bytes32 y;
    }

    /// @dev A held call. Only its hash is stored; the full call is in `ActionHeld`.
    struct Pending {
        bytes32 callHash;
        uint64 expiresAt;
    }

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes public constant CTX_EXECUTE = "queue/agent-account/execute/v1";
    bytes public constant CTX_ERC1271 = "queue/agent-account/erc1271/v1";

    uint256 private constant PK_BYTES = 32;

    bytes4 private constant ERC1271_NO = 0xffffffff;

    /// @dev How long a held call waits for a human before it can no longer run.
    uint256 public constant PENDING_TTL = 24 hours;

    /// @dev What a passkey signature is for. Part of the challenge, so one kind can't be used as another.
    bytes32 public constant OP_APPROVE = keccak256("queue/agent-account/approve/v1");
    bytes32 public constant OP_REJECT = keccak256("queue/agent-account/reject/v1");
    bytes32 public constant OP_FREEZE = keccak256("queue/agent-account/freeze/v1");
    bytes32 public constant OP_TIGHTEN = keccak256("queue/agent-account/tighten/v1");

    /// @dev Where signatures are checked, in steps, before this account acts on them.
    SlhDsaStepVerifier public immutable I_VERIFIER;

    /// @dev The 32-byte public key in two halves, since an immutable cannot be `bytes`.
    bytes16 public immutable I_PK_SEED;
    bytes16 public immutable I_PK_ROOT;

    /// @dev The ERC-8004 registry this account registered in; `address(0)` if it did not register.
    IIdentityRegistry public immutable I_IDENTITY_REGISTRY;

    /// @dev This account's ERC-8004 agent id. Only meaningful when `I_IDENTITY_REGISTRY` is set (ids start at 0).
    uint256 public immutable I_AGENT_ID;

    /// @dev The USDC the policy counts. `address(0)`: every token call is unknown.
    address public immutable I_USDC;

    /// @dev The channel escrow the policy knows. `address(0)`: every escrow call is unknown.
    address public immutable I_ESCROW;

    /// @dev The only nonce `execute` accepts next. Goes up by one per signed call, run or held.
    uint256 private s_nonce;

    Policy private s_policy;

    /// @dev The day (`block.timestamp / 1 days`) `s_spentToday` counts, and what left on it.
    uint64 private s_day;
    uint192 private s_spentToday;

    /// @dev Held calls by the nonce they were signed under.
    mapping(uint256 id => Pending action) private s_pending;

    Guardian private s_guardian;

    /// @dev In every passkey challenge, and up by one per passkey action, so each passkey signature works once.
    uint256 private s_guardianNonce;

    /// @dev While frozen, every signed call is held.
    bool private s_frozen;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event Executed(uint256 indexed nonce, address indexed target, uint256 value, bytes data);
    /// @dev Everything a human needs to decide on the call: what it does and why it was held.
    event ActionHeld(
        uint256 indexed id, address indexed target, uint256 value, bytes data, Hold reason, uint256 expiresAt
    );
    event ActionCancelled(uint256 indexed id);
    event PolicySet(uint64 maxChannel, uint64 dailyLimit, uint64 maxApproval);
    event ActionApproved(uint256 indexed id);
    event ActionRejected(uint256 indexed id);
    event GuardianSet(bytes32 x, bytes32 y);
    event FrozenSet(bool frozen);

    /*//////////////////////////////////////////////////////////////
                               MODIFIERS
    //////////////////////////////////////////////////////////////*/

    modifier onlySelf() {
        if (msg.sender != address(this)) revert AgentAccount__NotSelf();
        _;
    }

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    /// @param verifier The step verifier the relayer runs signatures through.
    /// @param pk The agent's SLH-DSA-SHA2-128s public key: PK.seed then PK.root, 16 bytes each.
    /// @param usdc Token to link through HTS so this account can hold it. `address(0)` skips it.
    /// @param identityRegistry ERC-8004 registry to register in. `address(0)` skips it.
    /// @param agentURI The ERC-8004 registration file for this agent.
    /// @param escrow The channel escrow. `address(0)` leaves channels outside the policy (held).
    /// @param policy The starting spending policy.
    /// @param guardian The human's passkey public key; zero for none.
    /// @dev On Hedera an account must associate a token before it can receive it.
    constructor(
        SlhDsaStepVerifier verifier,
        bytes memory pk,
        address usdc,
        IIdentityRegistry identityRegistry,
        string memory agentURI,
        address escrow,
        Policy memory policy,
        Guardian memory guardian
    ) {
        if (address(verifier) == address(0)) revert AgentAccount__ZeroAddress();
        if (pk.length != PK_BYTES) revert AgentAccount__BadKeyLength();

        I_VERIFIER = verifier;
        bytes32 key = abi.decode(pk, (bytes32));
        I_PK_SEED = bytes16(key);
        I_PK_ROOT = bytes16(key << 128);
        I_IDENTITY_REGISTRY = identityRegistry;
        I_USDC = usdc;
        I_ESCROW = escrow;
        _setPolicy(policy);
        _setGuardian(guardian);

        if (usdc != address(0)) HederaTokens.associate(usdc);
        I_AGENT_ID = address(identityRegistry) == address(0) ? 0 : identityRegistry.register(agentURI);
    }

    /// @dev HBAR in. On Hedera `msg.value` is in tinybars (8 decimals).
    receive() external payable {}

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Makes a call this account's PQ key signed, if the policy allows it; otherwise holds it.
    /// @dev Open to anyone: the relayer only carries it. Checks, effects (nonce, spend, event), then the call,
    ///      so a call back into this account finds the nonce already used.
    /// @return result What the target returned; empty when the call was held.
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

        (Hold reason, uint256 spend) = s_frozen ? (Hold.Frozen, 0) : checkPolicy(target, value, data);
        if (reason != Hold.None) {
            uint256 expiresAt = block.timestamp + PENDING_TTL;
            s_pending[nonce] = Pending({callHash: callHashOf(target, value, data), expiresAt: uint64(expiresAt)});
            emit ActionHeld(nonce, target, value, data, reason, expiresAt);
            return result;
        }
        if (spend != 0) _recordSpend(spend);
        emit Executed(nonce, target, value, data);

        bool ok;
        (ok, result) = target.call{value: value}(data);
        if (!ok) revert AgentAccount__CallFailed(result);
    }

    /// @notice Sets the spending policy. Only through a signed call to this account: tightening runs at once,
    ///         loosening is held (checkpoint 16: a human approves it).
    function setPolicy(Policy calldata policy) external onlySelf {
        _setPolicy(policy);
    }

    /// @notice Drops a held call, so it can never run. Only through a signed call to this account.
    function cancel(uint256 id) external onlySelf {
        if (s_pending[id].callHash == bytes32(0)) revert AgentAccount__NotPending(id);
        delete s_pending[id];
        emit ActionCancelled(id);
    }

    /// @notice Changes or removes the guardian. Only through a signed call to this account, which is always held:
    ///         it runs once the current guardian approves it.
    function setGuardian(Guardian calldata guardian) external onlySelf {
        _setGuardian(guardian);
    }

    /// @notice Lifts a freeze. Only through a signed call to this account; while frozen every call is held, so it
    ///         runs once the guardian approves it.
    function unfreeze() external onlySelf {
        s_frozen = false;
        emit FrozenSet(false);
    }

    /// @notice Runs a held call the guardian approves with a passkey. Anyone may send it.
    /// @dev The call must be the one the PQ key signed (same hash). It counts toward the day's spend, past the limit
    ///      if need be: a human said yes.
    /// @param auth The passkey's WebAuthn assertion over `passkeyChallenge(OP_APPROVE, keccak256(id, callHash))`.
    /// @return result What the target returned.
    function approve(
        uint256 id,
        address target,
        uint256 value,
        bytes calldata data,
        WebAuthn.WebAuthnAuth calldata auth
    ) external nonReentrant returns (bytes memory result) {
        bytes32 callHash = _livePending(id);
        if (callHashOf(target, value, data) != callHash) revert AgentAccount__WrongCall(id);
        _checkPasskey(OP_APPROVE, keccak256(abi.encode(id, callHash)), auth);

        delete s_pending[id];
        (, uint256 spend) = checkPolicy(target, value, data);
        if (spend != 0) _recordSpend(spend);
        emit ActionApproved(id);

        bool ok;
        (ok, result) = target.call{value: value}(data);
        if (!ok) revert AgentAccount__CallFailed(result);
    }

    /// @notice Drops a held call the guardian says no to.
    /// @param auth Over `passkeyChallenge(OP_REJECT, keccak256(id, callHash))`.
    function reject(uint256 id, WebAuthn.WebAuthnAuth calldata auth) external {
        bytes32 callHash = s_pending[id].callHash;
        if (callHash == bytes32(0)) revert AgentAccount__NotPending(id);
        _checkPasskey(OP_REJECT, keccak256(abi.encode(id, callHash)), auth);
        delete s_pending[id];
        emit ActionRejected(id);
    }

    /// @notice The kill switch: from now on every signed call is held until the guardian approves it.
    /// @param auth Over `passkeyChallenge(OP_FREEZE, 0)`.
    function freeze(WebAuthn.WebAuthnAuth calldata auth) external {
        _checkPasskey(OP_FREEZE, bytes32(0), auth);
        s_frozen = true;
        emit FrozenSet(true);
    }

    /// @notice The guardian tightens the policy without the agent. Reverts if any limit would go up.
    /// @param auth Over `passkeyChallenge(OP_TIGHTEN, keccak256(abi.encode(policy)))`.
    function tighten(Policy calldata policy, WebAuthn.WebAuthnAuth calldata auth) external {
        if (!_isTighter(policy, s_policy)) revert AgentAccount__NotTighter();
        _checkPasskey(OP_TIGHTEN, keccak256(abi.encode(policy)), auth);
        _setPolicy(policy);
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

    function getPolicy() external view returns (Policy memory) {
        return s_policy;
    }

    function getGuardian() external view returns (Guardian memory) {
        return s_guardian;
    }

    function getGuardianNonce() external view returns (uint256) {
        return s_guardianNonce;
    }

    function isFrozen() external view returns (bool) {
        return s_frozen;
    }

    /// @notice The 32 bytes the passkey signs (as its WebAuthn challenge) for `op` on `subject`.
    /// @dev Pins the chain, this account and the guardian nonce, so a passkey signature works once, here.
    function passkeyChallenge(bytes32 op, bytes32 subject) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), op, subject, s_guardianNonce));
    }

    /// @notice What may still leave today before calls are held.
    function remainingToday() external view returns (uint256) {
        uint256 spent = _spentToday();
        uint256 limit = s_policy.dailyLimit;
        return spent >= limit ? 0 : limit - spent;
    }

    /// @notice A held call; `callHash` is zero if there is none under `id`.
    function pendingOf(uint256 id) external view returns (Pending memory) {
        return s_pending[id];
    }

    /// @notice Whether `id` is held and not yet expired.
    function isPending(uint256 id) external view returns (bool) {
        Pending memory action = s_pending[id];
        return action.callHash != bytes32(0) && block.timestamp < action.expiresAt;
    }

    /// @notice Whether the policy lets this call run now, and how much USDC it would spend toward today's limit.
    /// @dev The escrow can only pull from this account through `open`, which is counted, so approving the escrow
    ///      is not capped. Any other spender could pull without being counted, so its approval is.
    function checkPolicy(address target, uint256 value, bytes calldata data)
        public
        view
        returns (Hold reason, uint256 spend)
    {
        if (value != 0) return (Hold.SendsHbar, 0);
        if (data.length < 4 || target == address(0)) return (Hold.UnknownCall, 0);
        bytes4 selector = bytes4(data[:4]);
        Policy memory policy = s_policy;

        if (target == I_USDC) {
            if (selector == IERC20.transfer.selector) {
                (, spend) = abi.decode(data[4:], (address, uint256));
                return (_fitsToday(spend, policy) ? Hold.None : Hold.OverDailyLimit, spend);
            }
            if (selector == IERC20.approve.selector) {
                (address spender, uint256 amount) = abi.decode(data[4:], (address, uint256));
                if (spender == I_ESCROW || amount <= policy.maxApproval) return (Hold.None, 0);
                return (Hold.OverApprovalCap, 0);
            }
            return (Hold.UnknownCall, 0);
        }

        if (target == I_ESCROW) {
            if (selector == ChannelEscrow.open.selector) {
                (,, spend,) = abi.decode(data[4:], (bytes32, address, uint256, uint256));
                if (spend > policy.maxChannel) return (Hold.OverChannelCap, spend);
                return (_fitsToday(spend, policy) ? Hold.None : Hold.OverDailyLimit, spend);
            }
            if (selector == ChannelEscrow.close.selector || selector == ChannelEscrow.timeout.selector) {
                return (Hold.None, 0);
            }
            return (Hold.UnknownCall, 0);
        }

        if (target == address(I_IDENTITY_REGISTRY)) {
            return (selector == IIdentityRegistry.setAgentURI.selector ? Hold.None : Hold.UnknownCall, 0);
        }

        if (target == address(this)) {
            // `unfreeze` is harmless when not frozen; while frozen every call is held anyway.
            if (selector == this.cancel.selector || selector == this.unfreeze.selector) return (Hold.None, 0);
            if (selector == this.setPolicy.selector) {
                Policy memory next = abi.decode(data[4:], (Policy));
                return (_isTighter(next, policy) ? Hold.None : Hold.LoosensPolicy, 0);
            }
            if (selector == this.setGuardian.selector) return (Hold.ChangesGuardian, 0);
        }

        return (Hold.UnknownCall, 0);
    }

    /// @notice The hash a held call is stored under.
    function callHashOf(address target, uint256 value, bytes calldata data) public pure returns (bytes32) {
        return keccak256(abi.encode(target, value, keccak256(data)));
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

    function _setPolicy(Policy memory policy) internal {
        s_policy = policy;
        emit PolicySet(policy.maxChannel, policy.dailyLimit, policy.maxApproval);
    }

    function _setGuardian(Guardian memory guardian) internal {
        bool none = guardian.x == bytes32(0) && guardian.y == bytes32(0);
        if (!none && !P256.isValidPublicKey(guardian.x, guardian.y)) revert AgentAccount__BadGuardianKey();
        s_guardian = guardian;
        emit GuardianSet(guardian.x, guardian.y);
    }

    /// @dev Reverts unless the guardian's passkey signed `passkeyChallenge(op, subject)`; then spends the nonce.
    function _checkPasskey(bytes32 op, bytes32 subject, WebAuthn.WebAuthnAuth calldata auth) internal {
        Guardian memory guardian = s_guardian;
        if (guardian.x == bytes32(0) && guardian.y == bytes32(0)) revert AgentAccount__NoGuardian();
        bytes32 challenge = passkeyChallenge(op, subject);
        if (!WebAuthn.verify(abi.encodePacked(challenge), auth, guardian.x, guardian.y)) {
            revert AgentAccount__BadPasskeySignature();
        }
        ++s_guardianNonce;
    }

    /// @dev The call hash held under `id`, if it is still waiting.
    function _livePending(uint256 id) internal view returns (bytes32) {
        Pending memory action = s_pending[id];
        if (action.callHash == bytes32(0)) revert AgentAccount__NotPending(id);
        if (block.timestamp >= action.expiresAt) revert AgentAccount__Expired(id);
        return action.callHash;
    }

    function _recordSpend(uint256 amount) internal {
        uint64 today = uint64(block.timestamp / 1 days);
        if (s_day != today) {
            s_day = today;
            s_spentToday = 0;
        }
        s_spentToday += SafeCast.toUint192(amount);
    }

    function _isTighter(Policy memory next, Policy memory current) internal pure returns (bool) {
        return next.maxChannel <= current.maxChannel && next.dailyLimit <= current.dailyLimit
            && next.maxApproval <= current.maxApproval;
    }

    function _spentToday() internal view returns (uint256) {
        return s_day == block.timestamp / 1 days ? s_spentToday : 0;
    }

    function _fitsToday(uint256 amount, Policy memory policy) internal view returns (bool) {
        return amount <= policy.dailyLimit && _spentToday() + amount <= policy.dailyLimit;
    }
}

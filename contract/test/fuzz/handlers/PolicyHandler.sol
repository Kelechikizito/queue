// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Passkeys} from "test/utils/Passkeys.sol";

/// @dev The only thing the invariant fuzzer calls. The agent signs USDC transfers, channel opens and policy
///      changes of any size; the guardian approves held calls and freezes the agent with its passkey; time
///      moves. Each action is valid, so none reverts (`fail_on_revert`). Ghost variables record what left the
///      account on each day, and how much of it a human approved.
contract PolicyHandler is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant MAX_AMOUNT = 100e6;

    AgentAccount internal immutable i_account;
    MockStepVerifier internal immutable i_verifier;
    MockUsdc internal immutable i_usdc;
    ChannelEscrow internal immutable i_escrow;
    bytes32 internal immutable i_node;
    address internal immutable i_payee;
    bytes internal s_pk;

    /// @dev USDC that left the account, per day.
    mapping(uint256 day => uint256 amount) public s_outOn;
    /// @dev The highest daily limit in force at any point of each day. Signed calls only lower it; an approved
    ///      call may raise it.
    mapping(uint256 day => uint256 limit) public s_highestLimitOn;
    /// @dev The daily limit after the last action; set if any action ever raised it.
    uint256 internal s_lastLimit;
    bool public s_limitRose;
    uint256[] public s_days;
    uint256 public s_held;

    uint256 internal immutable i_guardianKey;

    /// @dev Calls held and not yet approved or expired.
    struct Held {
        uint256 id;
        address target;
        bytes data;
    }

    Held[] internal s_waiting;
    /// @dev USDC that left through calls the guardian approved, per day.
    mapping(uint256 day => uint256 amount) public s_approvedOutOn;
    /// @dev Set if a signed call ran (not held) while the agent was frozen.
    bool public s_ranWhileFrozen;
    uint256 public s_approved;

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(
        AgentAccount account,
        MockStepVerifier verifier,
        bytes memory pk,
        MockUsdc usdc,
        ChannelEscrow escrow,
        bytes32 node,
        address payee,
        uint256 guardianKey
    ) {
        i_guardianKey = guardianKey;
        i_account = account;
        i_verifier = verifier;
        s_pk = pk;
        i_usdc = usdc;
        i_escrow = escrow;
        i_node = node;
        i_payee = payee;
        s_lastLimit = account.getPolicy().dailyLimit;
        _noteDay();
    }

    /*//////////////////////////////////////////////////////////////
                                ACTIONS
    //////////////////////////////////////////////////////////////*/

    function transfer(uint256 amount) external {
        amount = bound(amount, 1, MAX_AMOUNT);
        _signAndExecute(address(i_usdc), abi.encodeCall(IERC20.transfer, (makeAddr("someone"), amount)));
    }

    function open(uint256 amount) external {
        amount = bound(amount, 1, MAX_AMOUNT);
        _signAndExecute(address(i_escrow), abi.encodeCall(ChannelEscrow.open, (i_node, i_payee, amount, 1 days)));
    }

    function setPolicy(uint64 maxChannel, uint64 dailyLimit, uint64 maxApproval) external {
        AgentAccount.Policy memory p = AgentAccount.Policy({
            maxChannel: uint64(bound(maxChannel, 0, MAX_AMOUNT)),
            dailyLimit: uint64(bound(dailyLimit, 0, 2 * MAX_AMOUNT)),
            maxApproval: uint64(bound(maxApproval, 0, MAX_AMOUNT))
        });
        _signAndExecute(address(i_account), abi.encodeCall(AgentAccount.setPolicy, (p)));
    }

    /// @dev The guardian approves one waiting call, if any is still live.
    function approve(uint256 seed) external {
        _dropExpired();
        if (s_waiting.length == 0) return;
        uint256 i = seed % s_waiting.length;
        Held memory held = s_waiting[i];
        s_waiting[i] = s_waiting[s_waiting.length - 1];
        s_waiting.pop();

        bytes32 subject = keccak256(abi.encode(held.id, i_account.callHashOf(held.target, 0, held.data)));
        WebAuthn.WebAuthnAuth memory auth =
            Passkeys.sign(i_guardianKey, i_account.passkeyChallenge(i_account.OP_APPROVE(), subject));
        uint256 before = i_usdc.balanceOf(address(i_account));
        // An approved call can still fail at its target (e.g. not enough USDC); that reverts and is fine to skip.
        try i_account.approve(held.id, held.target, 0, held.data, auth) {
            ++s_approved;
            s_approvedOutOn[block.timestamp / 1 days] += before - i_usdc.balanceOf(address(i_account));
        } catch {}
        // A limit a human approved may go up: that's the one way it can.
        s_lastLimit = i_account.getPolicy().dailyLimit;
        _noteHighest();
    }

    function freeze() external {
        if (i_account.isFrozen()) return;
        i_account.freeze(Passkeys.sign(i_guardianKey, i_account.passkeyChallenge(i_account.OP_FREEZE(), bytes32(0))));
    }

    function unfreeze() external {
        _signAndExecute(address(i_account), abi.encodeCall(AgentAccount.unfreeze, ()));
    }

    function warp(uint256 seconds_) external {
        vm.warp(block.timestamp + bound(seconds_, 1, 2 days));
        _noteDay();
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function daysSeen() external view returns (uint256) {
        return s_days.length;
    }

    function _signAndExecute(address target, bytes memory data) internal {
        uint256 nonce = i_account.getNonce();
        i_verifier.markVerified(
            s_pk, i_account.CTX_EXECUTE(), abi.encodePacked(i_account.messageOf(nonce, target, 0, data))
        );
        uint256 before = i_usdc.balanceOf(address(i_account));
        bool frozen = i_account.isFrozen();
        bytes memory result = i_account.execute(target, 0, data, nonce);
        if (i_account.isPending(nonce)) {
            ++s_held;
            s_waiting.push(Held({id: nonce, target: target, data: data}));
        } else if (frozen) {
            s_ranWhileFrozen = true;
        }
        result;
        s_outOn[block.timestamp / 1 days] += before - i_usdc.balanceOf(address(i_account));
        _noteLimit();
    }

    function _dropExpired() internal {
        for (uint256 i; i < s_waiting.length;) {
            if (i_account.isPending(s_waiting[i].id)) {
                ++i;
            } else {
                s_waiting[i] = s_waiting[s_waiting.length - 1];
                s_waiting.pop();
            }
        }
    }

    function _noteDay() internal {
        uint256 day = block.timestamp / 1 days;
        if (s_days.length == 0 || s_days[s_days.length - 1] != day) {
            s_days.push(day);
        }
        _noteHighest();
        _noteLimit();
    }

    function _noteHighest() internal {
        uint256 day = block.timestamp / 1 days;
        uint256 limit = i_account.getPolicy().dailyLimit;
        if (limit > s_highestLimitOn[day]) s_highestLimitOn[day] = limit;
    }

    function _noteLimit() internal {
        uint256 limit = i_account.getPolicy().dailyLimit;
        if (limit > s_lastLimit) s_limitRose = true;
        s_lastLimit = limit;
    }
}

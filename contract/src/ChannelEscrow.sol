// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {QueueDirectory} from "src/QueueDirectory.sol";
import {HederaTokens} from "src/hedera/HederaTokens.sol";

/**
 * @title ChannelEscrow
 * @author Kelechi Kizito Ugwu
 * @notice A buyer locks USDC once for one service, then pays per call with signed vouchers and no gas. The
 *         provider settles once, with the newest voucher.
 * @dev A voucher says "on channel C, for service S, I owe a total of X". Each one replaces the last, so only the
 *      newest matters. It is an EIP-712 message checked with `SignatureChecker`: ECDSA for a plain wallet,
 *      ERC-1271 for a contract. An `AgentAccount` answers ERC-1271 from its SLH-DSA key, checked beforehand in
 *      steps on `SlhDsaStepVerifier`, so a PQ buyer's vouchers are post-quantum.
 * @dev Only the payee can close: the buyer also holds every older (smaller) voucher and could settle with one.
 *      After expiry only `timeout` remains, and it always refunds the buyer, so anyone may call it.
 * @dev `open` only accepts services `QueueDirectory` lists, paid to the account it lists. The buyer passes the
 *      payee it resolved from ENS; a mismatch reverts, so a stale name or directory can't redirect the money.
 * @dev The fee in force at `open` is kept with the channel, so the owner can't change a deal already made.
 */
contract ChannelEscrow is Ownable2Step, EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error ChannelEscrow__ZeroAddress();
    error ChannelEscrow__ZeroAmount();
    error ChannelEscrow__FeeTooHigh(uint256 max, uint256 given);
    error ChannelEscrow__BadDuration(uint256 min, uint256 max, uint256 given);
    error ChannelEscrow__NotListed(bytes32 serviceNode);
    /// @dev The payee the buyer resolved is not the one `QueueDirectory` lists for this service.
    error ChannelEscrow__WrongPayee(address listed, address given);
    error ChannelEscrow__NotOpen(uint256 channelId);
    error ChannelEscrow__NotPayee(address payee);
    error ChannelEscrow__Expired(uint256 expiresAt);
    error ChannelEscrow__NotExpired(uint256 expiresAt);
    error ChannelEscrow__BadVoucher();
    /// @dev The payee may claim less than the buyer's voucher, never more.
    error ChannelEscrow__ClaimOverVoucher(uint256 voucher, uint256 claimed);

    /*//////////////////////////////////////////////////////////////
                           TYPE DECLARATIONS
    //////////////////////////////////////////////////////////////*/

    enum Status {
        None,
        Open,
        Closed,
        TimedOut
    }

    /// @dev Two slots: buyer + expiry + fee + status, payee; then the node and the deposit.
    struct Channel {
        address buyer;
        uint48 expiresAt;
        uint16 feeBps;
        Status status;
        address payee;
        bytes32 serviceNode;
        uint256 deposit;
    }

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes32 public constant VOUCHER_TYPEHASH =
        keccak256("Voucher(uint256 channelId,bytes32 serviceNode,uint256 cumulativeAmount)");

    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_FEE_BPS = 500;
    uint256 public constant MIN_DURATION = 1 hours;
    uint256 public constant MAX_DURATION = 30 days;

    IERC20 public immutable I_USDC;
    QueueDirectory public immutable I_DIRECTORY;

    /// @dev Receives the protocol fee. Must be able to hold USDC (on Hedera: associated).
    address private s_treasury;
    uint16 private s_feeBps;

    /// @dev Channel ids start at 1, so 0 is never a channel.
    uint256 private s_nextId = 1;
    mapping(uint256 channelId => Channel) private s_channels;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event Opened(
        uint256 indexed channelId,
        address indexed buyer,
        bytes32 indexed serviceNode,
        address payee,
        uint256 deposit,
        uint256 expiresAt,
        uint256 feeBps
    );
    event Closed(uint256 indexed channelId, uint256 paid, uint256 fee, uint256 refund);
    event TimedOut(uint256 indexed channelId, uint256 refund);
    event FeeSet(uint256 feeBps);
    event TreasurySet(address indexed treasury);

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    /// @param owner Sets the fee and the treasury. Two-step handover.
    /// @param usdc The payment token. Linked through HTS here so this contract can hold it.
    /// @param directory Only services it lists can be paid.
    /// @param treasury Receives the protocol fee.
    /// @param feeBps Protocol fee in basis points, at most `MAX_FEE_BPS`.
    constructor(address owner, IERC20 usdc, QueueDirectory directory, address treasury, uint16 feeBps)
        Ownable(owner)
        EIP712("Queue ChannelEscrow", "1")
    {
        if (address(usdc) == address(0) || address(directory) == address(0)) {
            revert ChannelEscrow__ZeroAddress();
        }
        I_USDC = usdc;
        I_DIRECTORY = directory;
        _setTreasury(treasury);
        _setFee(feeBps);

        HederaTokens.associate(address(usdc));
    }

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Locks `amount` USDC from the caller for `serviceNode`, payable to `payee`, for `duration` seconds.
    /// @dev The caller is the buyer and must have approved this contract. Its vouchers must verify for it.
    /// @param serviceNode The namehash of the service's ENS name, e.g. `llama-70b.alice.queue.eth`.
    /// @param payee The service's Hedera address, as the buyer resolved it from ENS.
    /// @return channelId The new channel, named in every voucher.
    function open(bytes32 serviceNode, address payee, uint256 amount, uint256 duration)
        external
        nonReentrant
        returns (uint256 channelId)
    {
        if (amount == 0) revert ChannelEscrow__ZeroAmount();
        if (duration < MIN_DURATION || duration > MAX_DURATION) {
            revert ChannelEscrow__BadDuration(MIN_DURATION, MAX_DURATION, duration);
        }
        (uint256 tokenId, address listed) = I_DIRECTORY.serviceOf(serviceNode);
        if (tokenId == 0) revert ChannelEscrow__NotListed(serviceNode);
        if (listed != payee) revert ChannelEscrow__WrongPayee(listed, payee);

        channelId = s_nextId++;
        // forge-lint: disable-next-line(unsafe-typecast) at most now + 30 days, far below 2^48 seconds
        uint48 expiresAt = uint48(block.timestamp + duration);
        uint16 feeBps = s_feeBps;
        s_channels[channelId] = Channel({
            buyer: msg.sender,
            expiresAt: expiresAt,
            feeBps: feeBps,
            status: Status.Open,
            payee: payee,
            serviceNode: serviceNode,
            deposit: amount
        });
        emit Opened(channelId, msg.sender, serviceNode, payee, amount, expiresAt, feeBps);

        I_USDC.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @notice The payee settles with the buyer's newest voucher: it is paid what it claims (at most the voucher,
    ///         capped at the deposit) minus the fee, and the buyer gets the rest back.
    /// @dev Vouchers are signed ahead of use, so the newest one usually covers a call that never happened. The
    ///      payee claims what its receipts show, and the buyer doesn't pay for the unused hold.
    /// @param voucherAmount The running total the buyer's voucher signs.
    /// @param claimed What the payee takes, at most `voucherAmount`.
    /// @param signature The buyer's signature over `voucherDigest(channelId, voucherAmount)`. Ignored by an
    ///        `AgentAccount` buyer, whose SLH-DSA signature was checked in steps beforehand.
    function close(uint256 channelId, uint256 voucherAmount, uint256 claimed, bytes calldata signature)
        external
        nonReentrant
    {
        Channel storage channel = _openChannel(channelId);
        if (msg.sender != channel.payee) revert ChannelEscrow__NotPayee(channel.payee);
        if (block.timestamp > channel.expiresAt) revert ChannelEscrow__Expired(channel.expiresAt);
        if (claimed > voucherAmount) revert ChannelEscrow__ClaimOverVoucher(voucherAmount, claimed);
        bytes32 digest = _voucherDigest(channelId, channel.serviceNode, voucherAmount);
        if (!SignatureChecker.isValidSignatureNowCalldata(channel.buyer, digest, signature)) {
            revert ChannelEscrow__BadVoucher();
        }

        (uint256 paid, uint256 fee, uint256 refund) = settlementOf(channel.deposit, claimed, channel.feeBps);
        channel.status = Status.Closed;
        // forge-lint: disable-next-line(reentrancy-events) the only call before it is a read-only ERC-1271 check
        emit Closed(channelId, paid, fee, refund);

        _pay(channel.payee, paid - fee);
        _pay(s_treasury, fee);
        _pay(channel.buyer, refund);
    }

    /// @notice After expiry, returns the whole deposit to the buyer. Anyone may call it.
    function timeout(uint256 channelId) external nonReentrant {
        Channel storage channel = _openChannel(channelId);
        if (block.timestamp <= channel.expiresAt) revert ChannelEscrow__NotExpired(channel.expiresAt);

        channel.status = Status.TimedOut;
        emit TimedOut(channelId, channel.deposit);

        _pay(channel.buyer, channel.deposit);
    }

    /// @notice Sets the fee for channels opened from now on.
    function setFee(uint16 feeBps) external onlyOwner {
        _setFee(feeBps);
    }

    function setTreasury(address treasury) external onlyOwner {
        _setTreasury(treasury);
    }

    function channelOf(uint256 channelId) external view returns (Channel memory) {
        return s_channels[channelId];
    }

    /// @notice What the buyer signs for a running total of `cumulativeAmount` on `channelId` (EIP-712).
    function voucherDigest(uint256 channelId, uint256 cumulativeAmount) external view returns (bytes32) {
        return _voucherDigest(channelId, s_channels[channelId].serviceNode, cumulativeAmount);
    }

    function getFeeBps() external view returns (uint256) {
        return s_feeBps;
    }

    function getTreasury() external view returns (address) {
        return s_treasury;
    }

    function getNextChannelId() external view returns (uint256) {
        return s_nextId;
    }

    /*//////////////////////////////////////////////////////////////
                            PUBLIC FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice How a close splits `deposit`: `paid` to the payee side (fee included), `refund` to the buyer.
    /// @dev A voucher above the deposit pays the deposit: the buyer promised at least that much.
    function settlementOf(uint256 deposit, uint256 cumulativeAmount, uint256 feeBps)
        public
        pure
        returns (uint256 paid, uint256 fee, uint256 refund)
    {
        paid = cumulativeAmount < deposit ? cumulativeAmount : deposit;
        fee = paid * feeBps / BPS;
        refund = deposit - paid;
    }

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    function _openChannel(uint256 channelId) internal view returns (Channel storage channel) {
        channel = s_channels[channelId];
        if (channel.status != Status.Open) revert ChannelEscrow__NotOpen(channelId);
    }

    function _voucherDigest(uint256 channelId, bytes32 serviceNode, uint256 cumulativeAmount)
        internal
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(VOUCHER_TYPEHASH, channelId, serviceNode, cumulativeAmount)));
    }

    /// @dev Skips zero amounts: Hedera's token service may refuse a zero transfer.
    function _pay(address to, uint256 amount) internal {
        if (amount != 0) I_USDC.safeTransfer(to, amount);
    }

    function _setFee(uint16 feeBps) internal {
        if (feeBps > MAX_FEE_BPS) revert ChannelEscrow__FeeTooHigh(MAX_FEE_BPS, feeBps);
        s_feeBps = feeBps;
        emit FeeSet(feeBps);
    }

    function _setTreasury(address treasury) internal {
        if (treasury == address(0)) revert ChannelEscrow__ZeroAddress();
        s_treasury = treasury;
        emit TreasurySet(treasury);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {HederaTokens} from "src/hedera/HederaTokens.sol";

/**
 * @title BondManager
 * @author Kelechi Kizito Ugwu
 * @notice Holds each agent account's bond: USDC its operator puts at stake, so that lying about inference
 *         costs money.
 * @dev Created by `AgentFactory` in its constructor, which makes the factory the only caller that can post.
 *      Bonds are filed under the agent account, the thing a buyer pays and a spot check accuses.
 * @dev Slashing (checkpoint 17): the spot-checker bought a call, re-ran its request on its own node and got a
 *      different answer. It may take the bond only for a receipt the account's PQ key really signed, checked in
 *      steps on the account's own verifier beforehand, so it can never accuse a provider of a claim the provider
 *      never made. Whether the re-run is right is the spot-checker's word: a trusted role, like the Namer.
 * @dev The whole bond goes: to the harmed buyer up to what the receipt says it paid (for a channel receipt the
 *      escrow knows the buyer), the rest to the escrow's treasury. `exact` receipts have no on-chain buyer, so
 *      their bond goes to the treasury, which refunds off-chain.
 * @dev Withdrawing a bond is cut for the hackathon: a bond stays while the operator is listed.
 */
contract BondManager is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error BondManager__ZeroAddress();
    error BondManager__NotFactory();
    error BondManager__BondTooSmall(uint256 minimum, uint256 given);
    error BondManager__NotSpotChecker();
    error BondManager__NoBond(address account);
    /// @dev The re-run gave the same answer: nothing to punish.
    error BondManager__NotALie();
    error BondManager__AlreadySlashed(bytes32 receiptDigest);
    /// @dev The account's PQ key has not been shown (in steps) to have signed this receipt.
    error BondManager__ReceiptNotSigned(bytes32 receiptDigest);

    /*//////////////////////////////////////////////////////////////
                           TYPE DECLARATIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev The receipt a provider signs for every call, as `agents/src/provider/receipt.ts` builds it.
    struct Receipt {
        uint256 channelId;
        bytes32 serviceNode;
        bytes32 requestHash;
        bytes32 outputHash;
        bytes32 modelHash;
        uint256 cumulativeAmount;
    }

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev The only caller allowed to post bonds: whoever deployed this contract.
    address public immutable I_FACTORY;

    /// @dev The bond token. On Hedera testnet, USDC `0.0.429274`.
    IERC20 public immutable I_TOKEN;

    /// @dev Smallest bond a new agent account may start with, in the token's units.
    uint256 public immutable I_MIN_BOND;

    /// @dev The SLH-DSA context providers sign receipts under.
    bytes public constant CTX_RECEIPT = "queue/receipt/v1";

    bytes32 public constant RECEIPT_TYPEHASH = keccak256(
        "Receipt(uint256 channelId,bytes32 serviceNode,bytes32 requestHash,bytes32 outputHash,bytes32 modelHash,uint256 cumulativeAmount)"
    );

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    /// @dev Receipts are signed in the escrow's name ("Queue Receipt" v1); slashed bonds go to its treasury.
    ChannelEscrow public immutable I_ESCROW;

    mapping(address account => uint256 amount) private s_bonds;

    address private s_spotChecker;

    mapping(bytes32 receiptDigest => bool slashed) private s_slashed;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event BondPosted(address indexed account, address indexed from, uint256 amount);
    /// @dev What the Namer listens for to prune the account's names and delist its services.
    event Slashed(
        address indexed account,
        bytes32 indexed receiptDigest,
        bytes32 claimedOutputHash,
        bytes32 checkedOutputHash,
        uint256 amount,
        address buyer,
        uint256 toBuyer
    );
    event SpotCheckerSet(address spotChecker);

    /*//////////////////////////////////////////////////////////////
                               MODIFIERS
    //////////////////////////////////////////////////////////////*/

    modifier onlyFactory() {
        _onlyFactory();
        _;
    }

    modifier onlySpotChecker() {
        if (msg.sender != s_spotChecker) revert BondManager__NotSpotChecker();
        _;
    }

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    /// @param token The bond token. Linked through HTS here so this contract can hold it.
    /// @param minBond Smallest bond accepted.
    /// @param escrow Whose receipts are slashable and whose treasury takes slashed bonds.
    /// @param owner Sets the spot-checker.
    constructor(IERC20 token, uint256 minBond, ChannelEscrow escrow, address owner) Ownable(owner) {
        if (address(token) == address(0) || address(escrow) == address(0)) revert BondManager__ZeroAddress();
        I_FACTORY = msg.sender;
        I_TOKEN = token;
        I_MIN_BOND = minBond;
        I_ESCROW = escrow;

        HederaTokens.associate(address(token));
    }

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Pulls `amount` from `from` as `account`'s bond. `from` must have approved this contract.
    function post(address account, address from, uint256 amount) external onlyFactory nonReentrant {
        if (amount < I_MIN_BOND) revert BondManager__BondTooSmall(I_MIN_BOND, amount);

        s_bonds[account] += amount;
        emit BondPosted(account, from, amount);

        I_TOKEN.safeTransferFrom(from, address(this), amount);
    }

    /// @notice Takes `account`'s whole bond for a signed receipt whose output a re-run did not reproduce.
    /// @dev Before calling, the receipt's SLH-DSA signature must be checked in steps on the account's verifier
    ///      (`CTX_RECEIPT`, over `receiptDigest(receipt)`). Each receipt can be slashed once.
    /// @param checkedOutputHash keccak256 of the output the spot-checker's own re-run gave.
    function slash(address account, Receipt calldata receipt, bytes32 checkedOutputHash)
        external
        onlySpotChecker
        nonReentrant
    {
        bytes32 digest = receiptDigest(receipt);
        if (s_slashed[digest]) revert BondManager__AlreadySlashed(digest);
        if (checkedOutputHash == receipt.outputHash) revert BondManager__NotALie();
        uint256 amount = s_bonds[account];
        // Only factory accounts have bonds, so `account` is an AgentAccount from here on.
        if (amount == 0) revert BondManager__NoBond(account);
        AgentAccount agent = AgentAccount(payable(account));
        if (!agent.I_VERIFIER().isVerified(agent.publicKey(), CTX_RECEIPT, abi.encodePacked(digest))) {
            revert BondManager__ReceiptNotSigned(digest);
        }

        s_bonds[account] = 0;
        s_slashed[digest] = true;
        (address buyer, uint256 toBuyer) = _harmedBuyer(account, receipt, amount);
        emit Slashed(account, digest, receipt.outputHash, checkedOutputHash, amount, buyer, toBuyer);

        if (toBuyer != 0) I_TOKEN.safeTransfer(buyer, toBuyer);
        if (amount != toBuyer) I_TOKEN.safeTransfer(I_ESCROW.getTreasury(), amount - toBuyer);
    }

    function setSpotChecker(address spotChecker) external onlyOwner {
        s_spotChecker = spotChecker;
        emit SpotCheckerSet(spotChecker);
    }

    function bondOf(address account) external view returns (uint256) {
        return s_bonds[account];
    }

    function getSpotChecker() external view returns (address) {
        return s_spotChecker;
    }

    function isSlashed(bytes32 digest) external view returns (bool) {
        return s_slashed[digest];
    }

    /// @notice The EIP-712 digest a provider signs for `receipt`: domain "Queue Receipt" v1, this chain, the escrow.
    function receiptDigest(Receipt calldata receipt) public view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("Queue Receipt"), keccak256("1"), block.chainid, address(I_ESCROW))
        );
        bytes32 structHash = keccak256(
            abi.encode(
                RECEIPT_TYPEHASH,
                receipt.channelId,
                receipt.serviceNode,
                receipt.requestHash,
                receipt.outputHash,
                receipt.modelHash,
                receipt.cumulativeAmount
            )
        );
        return MessageHashUtils.toTypedDataHash(domain, structHash);
    }

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev The buyer of the receipt's channel, if the escrow has one paying this account for this service, and
    ///      what it gets back: what the receipt says it paid so far, at most the bond.
    function _harmedBuyer(address account, Receipt calldata receipt, uint256 amount)
        internal
        view
        returns (address buyer, uint256 toBuyer)
    {
        ChannelEscrow.Channel memory channel = I_ESCROW.channelOf(receipt.channelId);
        if (channel.payee != account || channel.serviceNode != receipt.serviceNode) return (address(0), 0);
        buyer = channel.buyer;
        toBuyer = receipt.cumulativeAmount < amount ? receipt.cumulativeAmount : amount;
    }

    function _onlyFactory() internal view {
        if (msg.sender != I_FACTORY) revert BondManager__NotFactory();
    }
}

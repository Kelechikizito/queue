// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {HederaTokens} from "src/hedera/HederaTokens.sol";

/**
 * @title BondManager
 * @author Kelechi Kizito Ugwu
 * @notice Holds each agent account's bond: USDC its operator puts at stake, so that lying about inference
 *         costs money.
 * @dev Created by `AgentFactory` in its constructor, which makes the factory the only caller that can post.
 *      Bonds are filed under the agent account, the thing a buyer pays and a spot check accuses.
 * @dev Part 1 (checkpoint 7): posting only. Slashing and withdrawal come at checkpoint 17.
 */
contract BondManager is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error BondManager__ZeroAddress();
    error BondManager__NotFactory();
    error BondManager__BondTooSmall(uint256 minimum, uint256 given);

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev The only caller allowed to post bonds: whoever deployed this contract.
    address public immutable I_FACTORY;

    /// @dev The bond token. On Hedera testnet, USDC `0.0.429274`.
    IERC20 public immutable I_TOKEN;

    /// @dev Smallest bond a new agent account may start with, in the token's units.
    uint256 public immutable I_MIN_BOND;

    mapping(address account => uint256 amount) private s_bonds;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event BondPosted(address indexed account, address indexed from, uint256 amount);

    /*//////////////////////////////////////////////////////////////
                               MODIFIERS
    //////////////////////////////////////////////////////////////*/

    modifier onlyFactory() {
        _onlyFactory();
        _;
    }

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    /// @param token The bond token. Linked through HTS here so this contract can hold it.
    /// @param minBond Smallest bond accepted.
    constructor(IERC20 token, uint256 minBond) {
        if (address(token) == address(0)) revert BondManager__ZeroAddress();
        I_FACTORY = msg.sender;
        I_TOKEN = token;
        I_MIN_BOND = minBond;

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

    function bondOf(address account) external view returns (uint256) {
        return s_bonds[account];
    }

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    function _onlyFactory() internal view {
        if (msg.sender != I_FACTORY) revert BondManager__NotFactory();
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {BondManager} from "src/BondManager.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";

/**
 * @title AgentFactory
 * @author Kelechi Kizito Ugwu
 * @notice One call makes an operator's agent: a quantum-safe `AgentAccount`, its ERC-8004 entry and its bond.
 * @dev CREATE2 with a salt of (operator, PQ key), so the address is known before the call and nobody else
 *      can take it. The account registers itself in ERC-8004 from its constructor.
 * @dev `OperatorCreated` is what the Namer listens for to create the operator's ENS names (checkpoint 10).
 * @dev The operator picks the account's starting spending policy and guardian passkey. Both are part of the
 *      CREATE2 code, so the address commits to them too.
 */
contract AgentFactory is ReentrancyGuard {
    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error AgentFactory__ZeroAddress();
    /// @dev Checked up front: a CREATE2 collision would otherwise burn all the gas sent.
    error AgentFactory__AlreadyCreated(address account);

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    SlhDsaStepVerifier public immutable I_VERIFIER;
    IIdentityRegistry public immutable I_IDENTITY_REGISTRY;

    /// @dev USDC: linked by every new account, and the bond token.
    address public immutable I_USDC;

    /// @dev The channel escrow every new account's policy knows.
    address public immutable I_ESCROW;

    /// @dev Made in this constructor, so this factory is the only one that can post bonds.
    BondManager public immutable I_BOND_MANAGER;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event OperatorCreated(
        address indexed operator,
        address indexed account,
        uint256 indexed agentId,
        bytes pk,
        uint256 bond,
        string agentURI
    );

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    /// @param verifier The step verifier every new account uses.
    /// @param identityRegistry The live ERC-8004 IdentityRegistry.
    /// @param usdc USDC on Hedera; also the bond token.
    /// @param escrow The channel escrow accounts open channels on.
    /// @param minBond Smallest bond accepted, in USDC units (6 decimals).
    /// @param owner Owns the bond manager: sets its spot-checker.
    constructor(
        SlhDsaStepVerifier verifier,
        IIdentityRegistry identityRegistry,
        address usdc,
        address escrow,
        uint256 minBond,
        address owner
    ) {
        if (
            address(verifier) == address(0) || address(identityRegistry) == address(0) || usdc == address(0)
                || escrow == address(0)
        ) {
            revert AgentFactory__ZeroAddress();
        }
        I_VERIFIER = verifier;
        I_IDENTITY_REGISTRY = identityRegistry;
        I_USDC = usdc;
        I_ESCROW = escrow;
        I_BOND_MANAGER = new BondManager(IERC20(usdc), minBond, ChannelEscrow(escrow), owner);
    }

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Creates the caller's agent account for `pk`, registers it in ERC-8004 and takes `bond` USDC.
    /// @dev The caller must first approve `I_BOND_MANAGER` for `bond`. Reverts if this operator already
    ///      created an account for this key.
    /// @param pk The agent's 32-byte SLH-DSA public key.
    /// @param agentURI The agent's ERC-8004 registration file.
    /// @param bond USDC to put at stake, at least `I_BOND_MANAGER.I_MIN_BOND()`.
    /// @param policy The account's starting spending policy.
    /// @param guardian The human's passkey public key; zero for none.
    function create(
        bytes calldata pk,
        string calldata agentURI,
        uint256 bond,
        AgentAccount.Policy calldata policy,
        AgentAccount.Guardian calldata guardian
    ) external nonReentrant returns (AgentAccount account) {
        bytes32 salt = _salt(msg.sender, pk);
        address predicted = Create2.computeAddress(salt, keccak256(_initCode(pk, agentURI, policy, guardian)));
        if (predicted.code.length != 0) revert AgentFactory__AlreadyCreated(predicted);

        account = new AgentAccount{salt: salt}(
            I_VERIFIER, pk, I_USDC, I_IDENTITY_REGISTRY, agentURI, I_ESCROW, policy, guardian
        );
        emit OperatorCreated(msg.sender, address(account), account.I_AGENT_ID(), pk, bond, agentURI);

        I_BOND_MANAGER.post(address(account), msg.sender, bond);
    }

    /// @notice Where `create(pk, agentURI, …, policy, guardian)` from `operator` puts the account.
    function accountOf(
        address operator,
        bytes calldata pk,
        string calldata agentURI,
        AgentAccount.Policy calldata policy,
        AgentAccount.Guardian calldata guardian
    ) external view returns (address) {
        return Create2.computeAddress(_salt(operator, pk), keccak256(_initCode(pk, agentURI, policy, guardian)));
    }

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    function _salt(address operator, bytes calldata pk) internal pure returns (bytes32) {
        return keccak256(abi.encode(operator, pk));
    }

    function _initCode(
        bytes calldata pk,
        string calldata agentURI,
        AgentAccount.Policy calldata policy,
        AgentAccount.Guardian calldata guardian
    ) internal view returns (bytes memory) {
        return abi.encodePacked(
            type(AgentAccount).creationCode,
            abi.encode(I_VERIFIER, pk, I_USDC, I_IDENTITY_REGISTRY, agentURI, I_ESCROW, policy, guardian)
        );
    }
}

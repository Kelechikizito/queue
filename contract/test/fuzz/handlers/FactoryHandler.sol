// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {BondManager} from "src/BondManager.sol";
import {MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev The only thing the invariant fuzzer calls. Each call is a valid `create` from one of a few operators, or
///      a valid slash of a bonded account by the spot-checker, so every call must succeed (`fail_on_revert`).
///      Ghost variables record what should be true.
contract FactoryHandler is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant OPERATORS = 5;
    uint256 internal constant MAX_BOND = 1_000e6;

    AgentFactory internal immutable i_factory;
    BondManager internal immutable i_bonds;
    MockUsdc internal immutable i_usdc;

    address[] internal s_operators;
    AgentAccount[] public s_accounts;
    mapping(address account => uint256 bond) public s_expectedBond;
    uint256 public s_totalBonds;
    uint256 internal s_keyCounter;

    MockStepVerifier internal immutable i_verifier;
    mapping(address account => bytes pk) internal s_pkOf;
    mapping(address account => bool slashed) public s_wasSlashed;
    /// @dev USDC slashed bonds paid out (all to the treasury here: the receipts name no channel).
    uint256 public s_slashedOut;
    uint256 internal s_receiptCounter;

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(AgentFactory factory, MockUsdc usdc, MockStepVerifier verifier) {
        i_factory = factory;
        i_verifier = verifier;
        i_bonds = factory.I_BOND_MANAGER();
        i_usdc = usdc;
        for (uint256 i; i < OPERATORS; ++i) {
            address operator = makeAddr(string.concat("operator", vm.toString(i)));
            s_operators.push(operator);
            vm.prank(operator);
            usdc.approve(address(i_bonds), type(uint256).max);
        }
    }

    /*//////////////////////////////////////////////////////////////
                                ACTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev A random operator creates an agent with a fresh key and a random valid bond.
    function create(uint256 operatorSeed, uint256 bond, string calldata uri) external {
        address operator = s_operators[operatorSeed % OPERATORS];
        bond = bound(bond, i_bonds.I_MIN_BOND(), MAX_BOND);
        bytes memory pk = abi.encodePacked(keccak256(abi.encode("key", s_keyCounter++)));
        i_usdc.mint(operator, bond);

        vm.prank(operator);
        AgentAccount account = i_factory.create(pk, uri, bond, Policies.unlimited(), Policies.noGuardian());

        s_accounts.push(account);
        s_pkOf[address(account)] = pk;
        s_expectedBond[address(account)] = bond;
        s_totalBonds += bond;
    }

    /// @dev The spot-checker slashes a random still-bonded account for a fresh signed receipt.
    function slash(uint256 accountSeed) external {
        if (s_accounts.length == 0) return;
        AgentAccount account = s_accounts[accountSeed % s_accounts.length];
        uint256 bond = i_bonds.bondOf(address(account));
        if (bond == 0) return;

        BondManager.Receipt memory receipt = BondManager.Receipt({
            channelId: uint256(keccak256(abi.encode("exact", s_receiptCounter++))),
            serviceNode: keccak256("service"),
            requestHash: keccak256("request"),
            outputHash: keccak256("claimed"),
            modelHash: keccak256("model"),
            cumulativeAmount: 1
        });
        i_verifier.markVerified(
            s_pkOf[address(account)], i_bonds.CTX_RECEIPT(), abi.encodePacked(i_bonds.receiptDigest(receipt))
        );
        vm.prank(i_bonds.getSpotChecker());
        i_bonds.slash(address(account), receipt, keccak256("re-run"));

        s_expectedBond[address(account)] = 0;
        s_wasSlashed[address(account)] = true;
        s_totalBonds -= bond;
        s_slashedOut += bond;
    }

    /*//////////////////////////////////////////////////////////////
                                 VIEWS
    //////////////////////////////////////////////////////////////*/

    function accountCount() external view returns (uint256) {
        return s_accounts.length;
    }
}

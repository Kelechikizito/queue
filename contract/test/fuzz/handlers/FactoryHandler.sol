// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {BondManager} from "src/BondManager.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev The only thing the invariant fuzzer calls. Each call is a valid `create` from one of a few operators,
///      so every call must succeed (`fail_on_revert`). Ghost variables record what should be true.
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

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(AgentFactory factory, MockUsdc usdc) {
        i_factory = factory;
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
        s_expectedBond[address(account)] = bond;
        s_totalBonds += bond;
    }

    /*//////////////////////////////////////////////////////////////
                                 VIEWS
    //////////////////////////////////////////////////////////////*/

    function accountCount() external view returns (uint256) {
        return s_accounts.length;
    }
}

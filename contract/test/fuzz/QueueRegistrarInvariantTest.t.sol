// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {StdInvariant} from "forge-std/StdInvariant.sol";

import {RegistrarHandler} from "test/fuzz/handlers/RegistrarHandler.sol";
import {EnsSepolia} from "test/utils/EnsSepolia.sol";

/// @dev After any sequence of list, prune, re-price and cross-operator writes, what resolves through the
///      Universal Resolver is exactly what the Namer and each operator's own key did. Few runs: it is a fork.
/// forge-config: default.invariant.runs = 16
/// forge-config: default.invariant.depth = 20
contract QueueRegistrarInvariantTest is StdInvariant, EnsSepolia {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    RegistrarHandler internal handler;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        _forkAndDeploy();
        handler = new RegistrarHandler(registrar, namer);
        targetContract(address(handler));
    }

    /*//////////////////////////////////////////////////////////////
                               INVARIANTS
    //////////////////////////////////////////////////////////////*/

    /// @dev Every service's resolved price is the last one its own operator's key set, and "" once pruned.
    ///      Cross-operator writes never land.
    function invariantPricesAreOnlyTheOwnersAndPrunedNamesAreEmpty() public view {
        for (uint256 op; op < handler.OPERATORS(); ++op) {
            for (uint256 svc; svc < handler.SERVICES(); ++svc) {
                assertEq(
                    _resolveText(handler.nameOf(op, svc), "queue.price"), handler.s_price(op, svc), "price drifted"
                );
            }
        }
    }

    /// @dev Live services are registered to their operator's wallet; pruned ones to nobody.
    function invariantLiveServicesAreOwnedByTheirOperator() public view {
        for (uint256 op; op < handler.OPERATORS(); ++op) {
            string memory label = handler.s_operators(op);
            address wallet = registrar.I_QUEUE_REGISTRY().getOwner(uint256(keccak256(bytes(label))));
            for (uint256 svc; svc < handler.SERVICES(); ++svc) {
                address owner =
                    registrar.operatorOf(label).registry.getOwner(uint256(keccak256(bytes(handler.s_services(svc)))));
                assertEq(owner, handler.s_live(op, svc) ? wallet : address(0), "wrong service owner");
            }
        }
    }
}

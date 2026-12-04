// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {IPermissionedResolver} from "@ensdomains/contracts-v2/resolver/interfaces/IPermissionedResolver.sol";
import {NameCoder} from "@ens/contracts/utils/NameCoder.sol";

import {QueueRegistrar} from "src/QueueRegistrar.sol";

/// @dev Plays the Namer and the operators' record keys over three operators and three service labels: lists,
///      prunes, re-prices, and has record keys try other operators' prices. Every call made must succeed, and
///      every forbidden write must fail (`fail_on_revert`).
contract RegistrarHandler is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 public constant OPERATORS = 3;
    uint256 public constant SERVICES = 3;

    QueueRegistrar internal immutable i_registrar;
    address internal immutable i_namer;

    string[OPERATORS] public s_operators = ["alice", "bob", "carol"];
    string[SERVICES] public s_services = ["llama", "qwen", "mistral"];
    address[OPERATORS] public s_keys;

    /// @dev Ghost state: which services are live, and the price each was last given.
    mapping(uint256 op => mapping(uint256 svc => bool live)) public s_live;
    mapping(uint256 op => mapping(uint256 svc => string price)) public s_price;
    uint256 public s_crossWritesBlocked;

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(QueueRegistrar registrar, address namer) {
        i_registrar = registrar;
        i_namer = namer;
        // Labels are project-specific: plain makeAddr("alice") has code on Sepolia, which refuses the ERC-1155 name.
        for (uint256 i; i < OPERATORS; ++i) {
            s_keys[i] = makeAddr(string.concat("queue-record-key-", s_operators[i]));
            vm.prank(namer);
            registrar.registerOperator(
                s_operators[i], makeAddr(string.concat("queue-wallet-", s_operators[i])), s_keys[i], new bytes[](0)
            );
        }
    }

    /*//////////////////////////////////////////////////////////////
                                ACTIONS
    //////////////////////////////////////////////////////////////*/

    function list(uint256 opSeed, uint256 svcSeed) external {
        (uint256 op, uint256 svc) = (opSeed % OPERATORS, svcSeed % SERVICES);
        if (s_live[op][svc]) return;
        vm.prank(i_namer);
        i_registrar.registerService(s_operators[op], s_services[svc], new bytes[](0));
        s_live[op][svc] = true;
        s_price[op][svc] = "";
    }

    function prune(uint256 opSeed, uint256 svcSeed) external {
        (uint256 op, uint256 svc) = (opSeed % OPERATORS, svcSeed % SERVICES);
        if (!s_live[op][svc]) return;
        vm.prank(i_namer);
        i_registrar.pruneService(s_operators[op], s_services[svc]);
        s_live[op][svc] = false;
        s_price[op][svc] = "";
    }

    function reprice(uint256 opSeed, uint256 svcSeed, uint16 price) external {
        (uint256 op, uint256 svc) = (opSeed % OPERATORS, svcSeed % SERVICES);
        if (!s_live[op][svc]) return;
        string memory value = vm.toString(price);
        IPermissionedResolver resolver = resolverOf(op); // before the prank: it makes a call
        vm.prank(s_keys[op]);
        resolver.setText(NameCoder.encode(nameOf(op, svc)), "queue.price", value);
        s_price[op][svc] = value;
    }

    /// @dev One operator's record key tries to set another operator's price. Must always fail.
    function crossWrite(uint256 fromSeed, uint256 toSeed, uint256 svcSeed) external {
        (uint256 from, uint256 to, uint256 svc) = (fromSeed % OPERATORS, toSeed % OPERATORS, svcSeed % SERVICES);
        if (from == to) return;
        address target = address(resolverOf(to)); // before the prank: it makes a call
        bytes memory call = abi.encodeWithSignature(
            "setText(bytes,string,string)", NameCoder.encode(nameOf(to, svc)), "queue.price", "0"
        );
        vm.prank(s_keys[from]);
        (bool ok,) = target.call(call);
        assertFalse(ok, "a record key wrote another operator's price");
        ++s_crossWritesBlocked;
    }

    /*//////////////////////////////////////////////////////////////
                                 VIEWS
    //////////////////////////////////////////////////////////////*/

    function resolverOf(uint256 op) public view returns (IPermissionedResolver) {
        return i_registrar.operatorOf(s_operators[op]).resolver;
    }

    function nameOf(uint256 op, uint256 svc) public view returns (string memory) {
        return string.concat(s_services[svc], ".", s_operators[op], ".queue.eth");
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {QueueDirectory} from "src/QueueDirectory.sol";

/// @dev Plays the Namer over a fixed set of names and accounts: lists, updates and delists at random. Each call
///      is chosen to be valid, so every call must succeed (`fail_on_revert`).
contract DirectoryHandler is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 public constant NAMES = 6;

    QueueDirectory internal immutable i_directory;
    address internal immutable i_namer;

    string[] internal s_names;
    address[] public s_accounts;

    /// @dev Ghost state: what should be listed.
    mapping(uint256 nameIndex => bool listed) public s_listed;
    mapping(uint256 nameIndex => address account) public s_payee;
    uint256 public s_listedCount;
    uint256 public s_mintedCount;

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(QueueDirectory directory, address namer) {
        i_directory = directory;
        i_namer = namer;
        for (uint256 i; i < NAMES; ++i) {
            s_names.push(string.concat("svc", vm.toString(i), ".op", vm.toString(i % 3), ".queue.eth"));
        }
        for (uint256 i; i < 3; ++i) {
            s_accounts.push(makeAddr(string.concat("account", vm.toString(i))));
        }
    }

    /*//////////////////////////////////////////////////////////////
                                ACTIONS
    //////////////////////////////////////////////////////////////*/

    function list(uint256 nameSeed, uint256 accountSeed) external {
        uint256 i = nameSeed % NAMES;
        if (s_listed[i]) return;
        address account = s_accounts[accountSeed % s_accounts.length];

        vm.prank(i_namer);
        i_directory.list(s_names[i], account, "ctx", "https://x402.example");

        s_listed[i] = true;
        s_payee[i] = account;
        ++s_listedCount;
        ++s_mintedCount;
    }

    function delist(uint256 nameSeed) external {
        uint256 i = nameSeed % NAMES;
        if (!s_listed[i]) return;

        vm.prank(i_namer);
        i_directory.delist(nodeOf(i));

        s_listed[i] = false;
        delete s_payee[i];
        --s_listedCount;
    }

    function update(uint256 nameSeed, bytes calldata value) external {
        uint256 i = nameSeed % NAMES;
        if (!s_listed[i]) return;
        (uint256 tokenId,) = i_directory.serviceOf(nodeOf(i));

        vm.prank(i_namer);
        i_directory.setMetadata(tokenId, "context", value);
    }

    /*//////////////////////////////////////////////////////////////
                                 VIEWS
    //////////////////////////////////////////////////////////////*/

    function nodeOf(uint256 i) public view returns (bytes32) {
        return vm.ensNamehash(s_names[i]);
    }

    function accountCount() external view returns (uint256) {
        return s_accounts.length;
    }
}

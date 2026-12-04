// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Test} from "forge-std/Test.sol";

import {QueueDirectory} from "src/QueueDirectory.sol";
import {DirectoryHandler} from "test/fuzz/handlers/DirectoryHandler.sol";

/// @dev After any sequence of list, update and delist, the directory matches what the Namer did.
contract QueueDirectoryInvariantTest is StdInvariant, Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    QueueDirectory internal directory;
    DirectoryHandler internal handler;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        address namer = makeAddr("namer");
        directory = new QueueDirectory(makeAddr("owner"), namer);
        handler = new DirectoryHandler(directory, namer);
        targetContract(address(handler));
    }

    /*//////////////////////////////////////////////////////////////
                               INVARIANTS
    //////////////////////////////////////////////////////////////*/

    /// @dev A name is listed exactly when the Namer listed it and has not delisted it, and its token is held by
    ///      the payee it was listed with.
    function invariantListingMatchesTheNamer() public view {
        for (uint256 i; i < handler.NAMES(); ++i) {
            bytes32 node = handler.nodeOf(i);
            (uint256 tokenId, address payee) = directory.serviceOf(node);
            assertEq(directory.isListed(node), handler.s_listed(i), "listing differs from the Namer's actions");
            if (handler.s_listed(i)) {
                assertEq(payee, handler.s_payee(i), "wrong payee");
                assertEq(directory.ownerOf(tokenId), payee, "token not held by the payee");
                assertEq(directory.nodeOf(tokenId), node, "token points at another service");
            } else {
                assertEq(tokenId, 0, "delisted service still has a token");
            }
        }
    }

    /// @dev The Hedera address record always equals the holder, whatever the Namer updated.
    function invariantHederaAddressIsTheHolder() public view {
        for (uint256 i; i < handler.NAMES(); ++i) {
            (uint256 tokenId, address payee) = directory.serviceOf(handler.nodeOf(i));
            if (tokenId == 0) continue;
            assertEq(directory.metadata(tokenId, directory.KEY_HEDERA()), abi.encodePacked(payee), "address drifted");
        }
    }

    /// @dev Tokens held add up to services listed: nothing minted twice, nothing burnt left behind.
    function invariantTokensHeldEqualServicesListed() public view {
        uint256 held;
        for (uint256 i; i < handler.accountCount(); ++i) {
            held += directory.balanceOf(handler.s_accounts(i));
        }
        assertEq(held, handler.s_listedCount(), "tokens held differ from services listed");
    }
}

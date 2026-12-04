// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {QueueDirectory} from "src/QueueDirectory.sol";

contract QueueDirectoryFuzzTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev `cast namehash queue.eth`
    bytes32 internal constant QUEUE_ETH = 0xffb22a690cc39e106a4f62f3bb4080a9aa6dd8dcfa907682452ee14f15f02d9e;

    QueueDirectory internal directory;
    address internal namer = makeAddr("namer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        directory = new QueueDirectory(makeAddr("owner"), namer);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    /// @dev For any label, the service id is ENS's namehash of `<label>.queue.eth`, worked out independently here.
    function testFuzzServiceIdIsTheNamehash(uint64 seed, address account) public {
        // ARRANGE
        vm.assume(account != address(0) && account.code.length == 0);
        string memory label = string.concat("svc-", vm.toString(seed));
        bytes32 expected = keccak256(abi.encode(QUEUE_ETH, keccak256(bytes(label))));

        // ACT
        vm.prank(namer);
        uint256 tokenId = directory.list(string.concat(label, ".queue.eth"), account, "", "");

        // ASSERT
        assertEq(directory.nodeOf(tokenId), expected, "service id is not the namehash");
        assertTrue(directory.isListed(expected), "not listed under its namehash");
        assertEq(directory.ownerOf(tokenId), account, "token not held by the payee");
        assertEq(directory.metadata(tokenId, directory.KEY_HEDERA()), abi.encodePacked(account), "hedera address");
    }

    function testFuzzStrangersCannotWrite(address caller, string calldata key, bytes calldata value) public {
        // ARRANGE
        vm.assume(caller != namer);
        vm.prank(namer);
        uint256 tokenId = directory.list("alice.queue.eth", makeAddr("account"), "", "");
        bytes32 node = directory.nodeOf(tokenId);

        // ACT / ASSERT
        vm.startPrank(caller);
        vm.expectRevert(QueueDirectory.QueueDirectory__NotNamer.selector);
        directory.list("bob.queue.eth", caller, "", "");
        vm.expectRevert(QueueDirectory.QueueDirectory__NotNamer.selector);
        directory.setMetadata(tokenId, key, value);
        vm.expectRevert(QueueDirectory.QueueDirectory__NotNamer.selector);
        directory.delist(node);
        vm.stopPrank();
    }

    function testFuzzNamerCanSetAnyKeyButTheHederaAddress(string calldata key, bytes calldata value) public {
        // ARRANGE
        vm.assume(keccak256(bytes(key)) != keccak256(bytes(directory.KEY_HEDERA())));
        vm.prank(namer);
        uint256 tokenId = directory.list("alice.queue.eth", makeAddr("account"), "", "");

        // ACT
        vm.prank(namer);
        directory.setMetadata(tokenId, key, value);

        // ASSERT
        assertEq(directory.metadata(tokenId, key), value, "value not stored");
    }

    function testFuzzTokensNeverMove(address to) public {
        // ARRANGE
        address account = makeAddr("account");
        vm.assume(to != address(0) && to != account);
        vm.prank(namer);
        uint256 tokenId = directory.list("alice.queue.eth", account, "", "");

        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__NotTransferable.selector);
        vm.prank(account);
        directory.transferFrom(account, to, tokenId);
    }
}

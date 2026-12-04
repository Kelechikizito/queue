// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

import {QueueDirectory} from "src/QueueDirectory.sol";
import {IERC8048Metadata, IERC8048TokenMetadataAuthority} from "src/interfaces/IERC8048.sol";

contract QueueDirectoryTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant NAME = "llama-70b.alice.queue.eth";
    /// @dev `cast namehash llama-70b.alice.queue.eth`
    bytes32 internal constant NODE = 0x3465af7d3115e2ff3b9fbed8288b7d2766481563c8de9d164190ad6885adce22;
    string internal constant CONTEXT = "Llama 3.3 70B, temperature 0, fixed seed.";
    string internal constant X402 = "https://alice.example/x402";

    QueueDirectory internal directory;

    address internal owner = makeAddr("owner");
    address internal namer = makeAddr("namer");
    address internal account = makeAddr("aliceAccount");
    address internal stranger = makeAddr("stranger");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        directory = new QueueDirectory(owner, namer);
    }

    /*//////////////////////////////////////////////////////////////
                                  LIST
    //////////////////////////////////////////////////////////////*/

    function testListMintsToTheAccount() public {
        // ACT
        uint256 tokenId = _list();

        // ASSERT
        assertEq(tokenId, 1, "first token is not 1");
        assertEq(directory.ownerOf(tokenId), account, "token not held by the payee");
        assertTrue(directory.isListed(NODE), "service not listed");
        (uint256 listedId, address payee) = directory.serviceOf(NODE);
        assertEq(listedId, tokenId, "serviceOf token");
        assertEq(payee, account, "serviceOf payee");
        assertEq(directory.nodeOf(tokenId), NODE, "nodeOf");
    }

    function testServiceIdIsTheNamehashOfTheName() public {
        // ACT
        uint256 tokenId = _list();

        // ASSERT
        assertEq(directory.nodeOf(tokenId), NODE, "service id differs from cast namehash");
    }

    function testListWritesTheAgentProfile() public {
        // ACT
        uint256 tokenId = _list();

        // ASSERT
        assertEq(directory.metadata(tokenId, "context"), bytes(CONTEXT), "context");
        assertEq(directory.metadata(tokenId, "endpoint[x402]"), bytes(X402), "x402 endpoint");
        assertEq(directory.metadata(tokenId, "endpoint[ens]"), bytes(NAME), "ens name");
        assertEq(
            directory.metadata(tokenId, "address[0x0001000002012800]"), abi.encodePacked(account), "hedera address"
        );
        assertEq(directory.metadata(tokenId, "never-set"), "", "unset key not empty");
    }

    function testListEmitsListedAndMetadataSet() public {
        // ACT / ASSERT
        vm.expectEmit(true, true, true, true, address(directory));
        emit QueueDirectory.Listed(NODE, 1, account, NAME);
        vm.expectEmit(true, true, false, true, address(directory));
        emit IERC8048Metadata.MetadataSet(
            1, "address[0x0001000002012800]", "address[0x0001000002012800]", abi.encodePacked(account)
        );
        vm.expectEmit(true, true, false, true, address(directory));
        emit IERC8048Metadata.MetadataSet(1, "endpoint[ens]", "endpoint[ens]", bytes(NAME));
        vm.expectEmit(true, true, false, true, address(directory));
        emit IERC8048Metadata.MetadataSet(1, "context", "context", bytes(CONTEXT));
        vm.expectEmit(true, true, false, true, address(directory));
        emit IERC8048Metadata.MetadataSet(1, "endpoint[x402]", "endpoint[x402]", bytes(X402));
        _list();
    }

    function testOnlyTheNamerCanList() public {
        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__NotNamer.selector);
        vm.prank(stranger);
        directory.list(NAME, account, CONTEXT, X402);
    }

    function testListRejectsZeroAccount() public {
        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__ZeroAddress.selector);
        vm.prank(namer);
        directory.list(NAME, address(0), CONTEXT, X402);
    }

    function testListRejectsEmptyName() public {
        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__EmptyName.selector);
        vm.prank(namer);
        directory.list("", account, CONTEXT, X402);
    }

    function testListRejectsAMalformedName() public {
        // ACT / ASSERT
        vm.expectRevert();
        vm.prank(namer);
        directory.list("alice..queue.eth", account, CONTEXT, X402);
    }

    function testCannotListTheSameNameTwice() public {
        // ARRANGE
        _list();

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(QueueDirectory.QueueDirectory__AlreadyListed.selector, NODE, 1));
        vm.prank(namer);
        directory.list(NAME, stranger, CONTEXT, X402);
    }

    /*//////////////////////////////////////////////////////////////
                              SET METADATA
    //////////////////////////////////////////////////////////////*/

    function testNamerUpdatesARecord() public {
        // ARRANGE
        uint256 tokenId = _list();

        // ACT
        vm.expectEmit(true, true, false, true, address(directory));
        emit IERC8048Metadata.MetadataSet(tokenId, "endpoint[x402]", "endpoint[x402]", bytes("https://new.example"));
        vm.prank(namer);
        directory.setMetadata(tokenId, "endpoint[x402]", bytes("https://new.example"));

        // ASSERT
        assertEq(directory.metadata(tokenId, "endpoint[x402]"), bytes("https://new.example"), "not updated");
    }

    function testOnlyTheNamerCanSetMetadata() public {
        // ARRANGE
        uint256 tokenId = _list();

        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__NotNamer.selector);
        vm.prank(account);
        directory.setMetadata(tokenId, "context", "hijacked");
    }

    function testHederaAddressIsReserved() public {
        // ARRANGE
        uint256 tokenId = _list();

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(QueueDirectory.QueueDirectory__ReservedKey.selector, "address[0x0001000002012800]")
        );
        vm.prank(namer);
        directory.setMetadata(tokenId, "address[0x0001000002012800]", abi.encodePacked(stranger));
    }

    function testSetMetadataOnAMissingTokenReverts() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 7));
        vm.prank(namer);
        directory.setMetadata(7, "context", "x");
    }

    /*//////////////////////////////////////////////////////////////
                                 DELIST
    //////////////////////////////////////////////////////////////*/

    function testDelistBurnsTheToken() public {
        // ARRANGE
        uint256 tokenId = _list();

        // ACT
        vm.expectEmit(true, true, false, false, address(directory));
        emit QueueDirectory.Delisted(NODE, tokenId);
        vm.prank(namer);
        directory.delist(NODE);

        // ASSERT
        assertFalse(directory.isListed(NODE), "still listed");
        (uint256 listedId, address payee) = directory.serviceOf(NODE);
        assertEq(listedId, 0, "serviceOf still has a token");
        assertEq(payee, address(0), "serviceOf still has a payee");
        assertEq(directory.balanceOf(account), 0, "token not burnt");
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, tokenId));
        directory.ownerOf(tokenId);
    }

    function testDelistedRecordsStayAsHistory() public {
        // ARRANGE
        uint256 tokenId = _list();

        // ACT
        vm.prank(namer);
        directory.delist(NODE);

        // ASSERT
        assertEq(directory.metadata(tokenId, "endpoint[ens]"), bytes(NAME), "history lost");
        assertEq(directory.nodeOf(tokenId), NODE, "nodeOf lost");
    }

    function testRelistGetsANewToken() public {
        // ARRANGE
        _list();
        vm.prank(namer);
        directory.delist(NODE);

        // ACT
        uint256 tokenId = _list();

        // ASSERT
        assertEq(tokenId, 2, "relisting reused the old id");
        assertTrue(directory.isListed(NODE), "not relisted");
    }

    function testDelistUnknownServiceReverts() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(QueueDirectory.QueueDirectory__NotListed.selector, NODE));
        vm.prank(namer);
        directory.delist(NODE);
    }

    function testOnlyTheNamerCanDelist() public {
        // ARRANGE
        _list();

        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__NotNamer.selector);
        vm.prank(account);
        directory.delist(NODE);
    }

    /*//////////////////////////////////////////////////////////////
                              TRANSFERS
    //////////////////////////////////////////////////////////////*/

    function testTokenCannotBeTransferred() public {
        // ARRANGE
        uint256 tokenId = _list();

        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__NotTransferable.selector);
        vm.prank(account);
        directory.transferFrom(account, stranger, tokenId);
    }

    function testApprovedSpenderCannotTransferEither() public {
        // ARRANGE
        uint256 tokenId = _list();
        vm.prank(account);
        directory.approve(stranger, tokenId);

        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__NotTransferable.selector);
        vm.prank(stranger);
        directory.safeTransferFrom(account, stranger, tokenId);
    }

    /*//////////////////////////////////////////////////////////////
                         AUTHORITY AND ERC-165
    //////////////////////////////////////////////////////////////*/

    function testNamerIsTheMetadataAuthority() public view {
        // ACT / ASSERT
        assertEq(directory.tokenMetadataAuthority(), namer, "authority is not the Namer");
    }

    function testConstructorAnnouncesTheAuthority() public {
        // ACT / ASSERT
        vm.expectEmit(true, false, false, false);
        emit IERC8048TokenMetadataAuthority.TokenMetadataAuthoritySet(namer);
        new QueueDirectory(owner, namer);
    }

    function testOwnerReplacesTheNamer() public {
        // ARRANGE
        address newNamer = makeAddr("newNamer");

        // ACT
        vm.expectEmit(true, false, false, false, address(directory));
        emit IERC8048TokenMetadataAuthority.TokenMetadataAuthoritySet(newNamer);
        vm.prank(owner);
        directory.setNamer(newNamer);

        // ASSERT
        assertEq(directory.tokenMetadataAuthority(), newNamer, "authority not moved");
        vm.expectRevert(QueueDirectory.QueueDirectory__NotNamer.selector);
        vm.prank(namer);
        directory.list(NAME, account, CONTEXT, X402);
    }

    function testOnlyTheOwnerCanReplaceTheNamer() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, namer));
        vm.prank(namer);
        directory.setNamer(stranger);
    }

    function testRejectsZeroNamer() public {
        // ACT / ASSERT
        vm.expectRevert(QueueDirectory.QueueDirectory__ZeroAddress.selector);
        new QueueDirectory(owner, address(0));
    }

    function testSetNamerRejectsZero() public {
        // ACT / ASSERT
        vm.prank(owner);
        vm.expectRevert(QueueDirectory.QueueDirectory__ZeroAddress.selector);
        directory.setNamer(address(0));
    }

    function testSupportsTheRightInterfaces() public view {
        // ACT / ASSERT
        assertTrue(directory.supportsInterface(0xdf670be1), "ERC-8048 metadata");
        assertTrue(directory.supportsInterface(0x04f90b41), "ERC-8048 metadata authority");
        assertTrue(directory.supportsInterface(0x80ac58cd), "ERC-721");
        assertTrue(directory.supportsInterface(0x01ffc9a7), "ERC-165");
        assertFalse(directory.supportsInterface(0xffffffff), "0xffffffff must be false");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _list() internal returns (uint256 tokenId) {
        vm.prank(namer);
        tokenId = directory.list(NAME, account, CONTEXT, X402);
    }
}

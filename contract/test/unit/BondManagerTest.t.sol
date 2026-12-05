// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {BondManager} from "src/BondManager.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev Slashing: who may, for which receipts, and where the bond goes. The mock verifier stands in for the
///      receipt's SLH-DSA check; the real one is in `SpotCheckSlashTest`.
contract BondManagerTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes internal constant PK = hex"ca401ca401ca401ca401ca401ca401ca401ca401ca401ca401ca401ca401ca40";
    string internal constant NAME = "llama-70b.carol.queue.eth";
    uint256 internal constant BOND = 5e6;

    MockStepVerifier internal verifier;
    MockUsdc internal usdc;
    ChannelEscrow internal escrow;
    BondManager internal bonds;
    AgentAccount internal carol;
    bytes32 internal node;

    address internal spotChecker = makeAddr("spotChecker");
    address internal treasury = makeAddr("treasury");
    address internal buyer = makeAddr("buyer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));

        verifier = new MockStepVerifier();
        usdc = new MockUsdc();
        address namer = makeAddr("namer");
        QueueDirectory directory = new QueueDirectory(makeAddr("owner"), namer);
        escrow = new ChannelEscrow(makeAddr("owner"), IERC20(address(usdc)), directory, treasury, 100);
        AgentFactory factory = new AgentFactory(
            SlhDsaStepVerifier(address(verifier)),
            IIdentityRegistry(address(new MockIdentityRegistry())),
            address(usdc),
            address(escrow),
            1e6,
            address(this)
        );
        bonds = factory.I_BOND_MANAGER();
        bonds.setSpotChecker(spotChecker);

        address operator = makeAddr("carolOperator");
        usdc.mint(operator, BOND);
        vm.startPrank(operator);
        usdc.approve(address(bonds), BOND);
        carol = factory.create(PK, "", BOND, Policies.unlimited(), Policies.noGuardian());
        vm.stopPrank();

        vm.prank(namer);
        node = directory.nodeOf(directory.list(NAME, address(carol), "", ""));
    }

    /*//////////////////////////////////////////////////////////////
                                 SLASH
    //////////////////////////////////////////////////////////////*/

    function testLieOnAChannelPaysTheBuyerBackThenTheTreasury() public {
        // ARRANGE: the buyer paid 2 USDC on a channel to carol; carol's signed receipt says so
        uint256 id = _openChannelToCarol();
        BondManager.Receipt memory receipt = _receipt(id, 2e6);
        bytes32 digest = _signed(receipt);

        // ACT
        vm.expectEmit(true, true, false, true, address(bonds));
        emit BondManager.Slashed(address(carol), digest, receipt.outputHash, keccak256("truth"), BOND, buyer, 2e6);
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));

        // ASSERT
        assertEq(bonds.bondOf(address(carol)), 0, "bond not taken");
        assertEq(usdc.balanceOf(buyer), 2e6, "buyer not paid back");
        assertEq(usdc.balanceOf(treasury), BOND - 2e6, "treasury did not get the rest");
        assertTrue(bonds.isSlashed(digest), "receipt not marked");
    }

    function testBuyerGetsBackAtMostTheBond() public {
        // ARRANGE
        BondManager.Receipt memory receipt = _receipt(_openChannelToCarol(), 9e6);
        _signed(receipt);

        // ACT
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));

        // ASSERT
        assertEq(usdc.balanceOf(buyer), BOND, "buyer got more than the bond");
        assertEq(usdc.balanceOf(treasury), 0, "treasury got something");
    }

    function testExactReceiptBondGoesToTheTreasury() public {
        // ARRANGE: an `exact` receipt; its channelId is a transaction id's hash, unknown to the escrow
        BondManager.Receipt memory receipt = _receipt(uint256(keccak256("0.0.5@1.2")), 0.01e6);
        _signed(receipt);

        // ACT
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));

        // ASSERT
        assertEq(usdc.balanceOf(treasury), BOND, "treasury did not get the bond");
    }

    function testChannelToSomeoneElseIsNotRefundedFromCarolsBond() public {
        // ARRANGE: a receipt naming a channel that pays someone else
        uint256 id = _openChannelToCarol();
        BondManager.Receipt memory receipt = _receipt(id, 2e6);
        receipt.serviceNode = keccak256("another service");
        _signed(receipt);

        // ACT
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));

        // ASSERT
        assertEq(usdc.balanceOf(buyer), 0, "refunded a buyer of another service");
        assertEq(usdc.balanceOf(treasury), BOND, "treasury did not get the bond");
    }

    function testUnsignedReceiptCannotBeSlashed() public {
        // ARRANGE: the spot-checker makes up a receipt carol never signed
        BondManager.Receipt memory receipt = _receipt(1, 2e6);
        bytes32 digest = bonds.receiptDigest(receipt);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(BondManager.BondManager__ReceiptNotSigned.selector, digest));
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));
    }

    function testReceiptSignedUnderAnotherContextCannotBeSlashed() public {
        // ARRANGE: the digest checked as an ERC-1271 approval, not as a receipt
        BondManager.Receipt memory receipt = _receipt(1, 2e6);
        bytes32 digest = bonds.receiptDigest(receipt);
        verifier.markVerified(PK, carol.CTX_ERC1271(), abi.encodePacked(digest));

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(BondManager.BondManager__ReceiptNotSigned.selector, digest));
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));
    }

    function testSameAnswerIsNotALie() public {
        // ARRANGE
        BondManager.Receipt memory receipt = _receipt(1, 2e6);
        _signed(receipt);

        // ACT / ASSERT
        vm.expectRevert(BondManager.BondManager__NotALie.selector);
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, receipt.outputHash);
    }

    function testReceiptIsSlashedOnce() public {
        // ARRANGE
        BondManager.Receipt memory receipt = _receipt(1, 2e6);
        bytes32 digest = _signed(receipt);
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(BondManager.BondManager__AlreadySlashed.selector, digest));
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));
    }

    function testNoBondNothingToSlash() public {
        // ARRANGE
        BondManager.Receipt memory first = _receipt(1, 2e6);
        BondManager.Receipt memory second = _receipt(2, 2e6);
        _signed(first);
        _signed(second);
        vm.prank(spotChecker);
        bonds.slash(address(carol), first, keccak256("truth"));

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(BondManager.BondManager__NoBond.selector, address(carol)));
        vm.prank(spotChecker);
        bonds.slash(address(carol), second, keccak256("truth"));
    }

    function testOnlyTheSpotCheckerSlashes() public {
        // ARRANGE
        BondManager.Receipt memory receipt = _receipt(1, 2e6);
        _signed(receipt);

        // ACT / ASSERT
        vm.expectRevert(BondManager.BondManager__NotSpotChecker.selector);
        vm.prank(buyer);
        bonds.slash(address(carol), receipt, keccak256("truth"));
    }

    function testOnlyTheOwnerSetsTheSpotChecker() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, spotChecker));
        vm.prank(spotChecker);
        bonds.setSpotChecker(spotChecker);
    }

    function testReceiptDigestIsTheEscrowsEip712Receipt() public view {
        // ARRANGE
        BondManager.Receipt memory r = _receipt(7, 3e6);
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Queue Receipt"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                bonds.RECEIPT_TYPEHASH(),
                r.channelId,
                r.serviceNode,
                r.requestHash,
                r.outputHash,
                r.modelHash,
                r.cumulativeAmount
            )
        );

        // ACT / ASSERT
        assertEq(bonds.receiptDigest(r), keccak256(abi.encodePacked("\x19\x01", domain, structHash)), "digest differs");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _openChannelToCarol() internal returns (uint256 id) {
        usdc.mint(buyer, 10e6);
        vm.startPrank(buyer);
        usdc.approve(address(escrow), 10e6);
        id = escrow.open(node, address(carol), 10e6, 1 days);
        vm.stopPrank();
    }

    function _receipt(uint256 channelId, uint256 cumulativeAmount) internal view returns (BondManager.Receipt memory) {
        return BondManager.Receipt({
            channelId: channelId,
            serviceNode: node,
            requestHash: keccak256("request"),
            outputHash: keccak256("a made-up answer"),
            modelHash: keccak256("llama3.3:70b"),
            cumulativeAmount: cumulativeAmount
        });
    }

    /// @dev Marks the receipt as signed by carol's PQ key, as the step verifier would after a real check.
    function _signed(BondManager.Receipt memory receipt) internal returns (bytes32 digest) {
        digest = bonds.receiptDigest(receipt);
        verifier.markVerified(PK, bonds.CTX_RECEIPT(), abi.encodePacked(digest));
    }
}

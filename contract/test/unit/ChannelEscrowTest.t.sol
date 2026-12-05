// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {HederaTokens} from "src/hedera/HederaTokens.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev Unit tests with a plain-wallet (ECDSA) buyer, so each test checks one rule. A post-quantum
///      `AgentAccount` buyer and provider are in `integration/ChannelPaymentTest`.
contract ChannelEscrowTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);

    string internal constant NAME = "llama-70b.alice.queue.eth";
    /// @dev `cast namehash llama-70b.alice.queue.eth`
    bytes32 internal constant NODE = 0x3465af7d3115e2ff3b9fbed8288b7d2766481563c8de9d164190ad6885adce22;

    uint16 internal constant FEE_BPS = 100; // 1%
    uint256 internal constant DEPOSIT = 10e6; // 10 USDC
    uint256 internal constant DURATION = 1 days;

    ChannelEscrow internal escrow;
    QueueDirectory internal directory;
    MockUsdc internal usdc;

    address internal owner = makeAddr("owner");
    address internal namer = makeAddr("namer");
    address internal treasury = makeAddr("treasury");
    address internal payee = makeAddr("aliceAccount");
    address internal stranger = makeAddr("stranger");
    address internal buyer;
    uint256 internal buyerKey;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        (buyer, buyerKey) = makeAddrAndKey("buyer");
        usdc = new MockUsdc();
        directory = new QueueDirectory(owner, namer);
        vm.prank(namer);
        directory.list(NAME, payee, "Llama 3.3 70B", "https://alice.example/x402");
        escrow = new ChannelEscrow(owner, IERC20(address(usdc)), directory, treasury, FEE_BPS);

        usdc.mint(buyer, 100e6);
        vm.prank(buyer);
        usdc.approve(address(escrow), type(uint256).max);
    }

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    function testConstructorWiresEverything() public view {
        // ASSERT
        assertEq(address(escrow.I_USDC()), address(usdc), "usdc");
        assertEq(address(escrow.I_DIRECTORY()), address(directory), "directory");
        assertEq(escrow.getTreasury(), treasury, "treasury");
        assertEq(escrow.getFeeBps(), FEE_BPS, "fee");
        assertEq(escrow.owner(), owner, "owner");
        assertEq(escrow.getNextChannelId(), 1, "ids start at 1");
    }

    function testConstructorLinksUsdc() public view {
        // ASSERT
        assertEq(MockHts(HTS).s_account(), address(escrow), "associated the wrong account");
        assertEq(MockHts(HTS).s_token(), address(usdc), "associated the wrong token");
    }

    function testConstructorRevertsWhenHtsRefuses() public {
        // ARRANGE
        vm.store(HTS, bytes32(0), bytes32(uint256(167))); // TOKEN_ALREADY_ASSOCIATED…, anything but 22

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(HederaTokens.HederaTokens__AssociateFailed.selector, int64(167)));
        new ChannelEscrow(owner, IERC20(address(usdc)), directory, treasury, FEE_BPS);
    }

    function testConstructorRevertsOnZeroAddresses() public {
        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__ZeroAddress.selector);
        new ChannelEscrow(owner, IERC20(address(0)), directory, treasury, FEE_BPS);

        vm.expectRevert(ChannelEscrow.ChannelEscrow__ZeroAddress.selector);
        new ChannelEscrow(owner, IERC20(address(usdc)), QueueDirectory(address(0)), treasury, FEE_BPS);

        vm.expectRevert(ChannelEscrow.ChannelEscrow__ZeroAddress.selector);
        new ChannelEscrow(owner, IERC20(address(usdc)), directory, address(0), FEE_BPS);
    }

    function testConstructorRevertsOnFeeAboveMax() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__FeeTooHigh.selector, 500, 501));
        new ChannelEscrow(owner, IERC20(address(usdc)), directory, treasury, 501);
    }

    /*//////////////////////////////////////////////////////////////
                                  OPEN
    //////////////////////////////////////////////////////////////*/

    function testOpenLocksTheDeposit() public {
        // ACT
        uint256 id = _open();

        // ASSERT
        ChannelEscrow.Channel memory c = escrow.channelOf(id);
        assertEq(id, 1, "first channel is not 1");
        assertEq(c.buyer, buyer, "buyer");
        assertEq(c.payee, payee, "payee");
        assertEq(c.serviceNode, NODE, "service node");
        assertEq(c.deposit, DEPOSIT, "deposit");
        assertEq(c.expiresAt, block.timestamp + DURATION, "expiry");
        assertEq(c.feeBps, FEE_BPS, "fee not kept with the channel");
        assertEq(uint8(c.status), uint8(ChannelEscrow.Status.Open), "status");
        assertEq(usdc.balanceOf(address(escrow)), DEPOSIT, "escrow did not take the deposit");
        assertEq(usdc.balanceOf(buyer), 100e6 - DEPOSIT, "buyer balance");
        assertEq(escrow.getNextChannelId(), 2, "next id");
    }

    function testOpenEmitsOpened() public {
        // ACT / ASSERT
        vm.expectEmit(true, true, true, true, address(escrow));
        emit ChannelEscrow.Opened(1, buyer, NODE, payee, DEPOSIT, block.timestamp + DURATION, FEE_BPS);
        _open();
    }

    function testOpenRefusesAServiceThatIsNotListed() public {
        // ARRANGE
        bytes32 unlisted = keccak256("qwen.bob.queue.eth");

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotListed.selector, unlisted));
        vm.prank(buyer);
        escrow.open(unlisted, payee, DEPOSIT, DURATION);
    }

    function testOpenRefusesADelistedService() public {
        // ARRANGE
        vm.prank(namer);
        directory.delist(NODE);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotListed.selector, NODE));
        _open();
    }

    function testOpenRefusesAPayeeTheDirectoryDoesNotList() public {
        // ACT / ASSERT: a stale or forged ENS answer can't redirect the money
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__WrongPayee.selector, payee, stranger));
        vm.prank(buyer);
        escrow.open(NODE, stranger, DEPOSIT, DURATION);
    }

    function testOpenRefusesZeroAmount() public {
        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__ZeroAmount.selector);
        vm.prank(buyer);
        escrow.open(NODE, payee, 0, DURATION);
    }

    function testOpenRefusesDurationsOutOfBounds() public {
        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__BadDuration.selector, 1 hours, 30 days, 1 hours - 1)
        );
        vm.prank(buyer);
        escrow.open(NODE, payee, DEPOSIT, 1 hours - 1);

        vm.expectRevert(
            abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__BadDuration.selector, 1 hours, 30 days, 30 days + 1)
        );
        vm.prank(buyer);
        escrow.open(NODE, payee, DEPOSIT, 30 days + 1);
    }

    function testOpenNeedsTheBuyersApproval() public {
        // ARRANGE
        usdc.mint(stranger, DEPOSIT);

        // ACT / ASSERT
        vm.expectPartialRevert(bytes4(keccak256("ERC20InsufficientAllowance(address,uint256,uint256)")));
        vm.prank(stranger);
        escrow.open(NODE, payee, DEPOSIT, DURATION);
    }

    /*//////////////////////////////////////////////////////////////
                                 CLOSE
    //////////////////////////////////////////////////////////////*/

    function testCloseSplitsPaymentFeeAndRefund() public {
        // ARRANGE: 3 USDC used of 10
        uint256 id = _open();
        uint256 owed = 3e6;

        // ACT
        vm.expectEmit(true, false, false, true, address(escrow));
        emit ChannelEscrow.Closed(id, owed, 30_000, DEPOSIT - owed);
        _close(id, owed);

        // ASSERT
        assertEq(usdc.balanceOf(payee), owed - 30_000, "payee: total minus 1% fee");
        assertEq(usdc.balanceOf(treasury), 30_000, "treasury: 1% fee");
        assertEq(usdc.balanceOf(buyer), 100e6 - owed, "buyer: refund of the unused 7");
        assertEq(usdc.balanceOf(address(escrow)), 0, "escrow kept money");
        assertEq(uint8(escrow.channelOf(id).status), uint8(ChannelEscrow.Status.Closed), "status");
    }

    function testOnlyTheNewestVoucherMatters() public {
        // ARRANGE: the buyer signed 1, 2 then 3 USDC; the payee holds all three
        uint256 id = _open();
        _sign(id, 1e6);
        _sign(id, 2e6);

        // ACT: the payee settles with the newest
        _close(id, 3e6);

        // ASSERT
        assertEq(usdc.balanceOf(payee) + usdc.balanceOf(treasury), 3e6, "not paid the running total");
    }

    function testVoucherAboveTheDepositPaysTheDeposit() public {
        // ARRANGE
        uint256 id = _open();

        // ACT
        _close(id, DEPOSIT * 5);

        // ASSERT
        assertEq(usdc.balanceOf(payee) + usdc.balanceOf(treasury), DEPOSIT, "paid more than the deposit");
        assertEq(usdc.balanceOf(buyer), 100e6 - DEPOSIT, "buyer refunded from nothing");
    }

    function testZeroVoucherRefundsEverything() public {
        // ARRANGE
        uint256 id = _open();

        // ACT
        _close(id, 0);

        // ASSERT
        assertEq(usdc.balanceOf(buyer), 100e6, "buyer not fully refunded");
        assertEq(usdc.balanceOf(payee), 0, "payee paid for nothing");
    }

    function testCloseUsesTheFeeFromOpen() public {
        // ARRANGE: the owner raises the fee after the channel opened
        uint256 id = _open();
        vm.prank(owner);
        escrow.setFee(500);

        // ACT
        _close(id, 10e6);

        // ASSERT
        assertEq(usdc.balanceOf(treasury), 0.1e6, "fee changed under an open channel");
    }

    function testPayeeCanClaimLessThanTheVoucher() public {
        // ARRANGE: the buyer signed 3 USDC ahead of use; the payee's receipts show 2.7 were used
        uint256 id = _open();
        bytes memory sig = _sign(id, 3e6);
        uint256 before = usdc.balanceOf(buyer);

        // ACT
        vm.prank(payee);
        escrow.close(id, 3e6, 2.7e6, sig);

        // ASSERT
        assertEq(usdc.balanceOf(payee), 2.7e6 - 0.027e6, "payee not paid what it claimed");
        assertEq(usdc.balanceOf(buyer) - before, DEPOSIT - 2.7e6, "buyer paid for the unused hold");
    }

    function testPayeeCannotClaimMoreThanTheVoucher() public {
        // ARRANGE
        uint256 id = _open();
        bytes memory sig = _sign(id, 3e6);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__ClaimOverVoucher.selector, 3e6, 3e6 + 1));
        vm.prank(payee);
        escrow.close(id, 3e6, 3e6 + 1, sig);
    }

    function testOnlyThePayeeCanClose() public {
        // ARRANGE: even the buyer, with its own valid (older) voucher
        uint256 id = _open();
        bytes memory sig = _sign(id, 1e6);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotPayee.selector, payee));
        vm.prank(buyer);
        escrow.close(id, 1e6, 1e6, sig);
    }

    function testCloseRefusesAVoucherSignedBySomeoneElse() public {
        // ARRANGE
        uint256 id = _open();
        (, uint256 strangerKey) = makeAddrAndKey("stranger-key");
        bytes memory sig = _signWith(strangerKey, escrow.voucherDigest(id, 3e6));

        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(payee);
        escrow.close(id, 3e6, 3e6, sig);
    }

    function testCloseRefusesARaisedAmount() public {
        // ARRANGE: signed for 3, claimed 4
        uint256 id = _open();
        bytes memory sig = _sign(id, 3e6);

        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(payee);
        escrow.close(id, 4e6, 4e6, sig);
    }

    function testCloseRefusesAVoucherFromAnotherChannel() public {
        // ARRANGE: two channels to the same service; a voucher for #1 used on #2
        uint256 first = _open();
        uint256 second = _open();
        bytes memory sig = _sign(first, 3e6);

        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(payee);
        escrow.close(second, 3e6, 3e6, sig);
    }

    function testCloseRefusesAVoucherForAnotherEscrow() public {
        // ARRANGE: the same voucher fields, signed for a different escrow contract (EIP-712 domain)
        uint256 id = _open();
        ChannelEscrow other = new ChannelEscrow(owner, IERC20(address(usdc)), directory, treasury, FEE_BPS);
        bytes memory sig = _signWith(buyerKey, other.voucherDigest(id, 3e6));

        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(payee);
        escrow.close(id, 3e6, 3e6, sig);
    }

    function testCloseRefusesAfterExpiry() public {
        // ARRANGE
        uint256 id = _open();
        bytes memory sig = _sign(id, 3e6);
        uint256 expiresAt = escrow.channelOf(id).expiresAt;
        vm.warp(expiresAt + 1);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__Expired.selector, expiresAt));
        vm.prank(payee);
        escrow.close(id, 3e6, 3e6, sig);
    }

    function testCloseWorksAtTheLastSecond() public {
        // ARRANGE
        uint256 id = _open();
        vm.warp(escrow.channelOf(id).expiresAt);

        // ACT
        _close(id, 3e6);

        // ASSERT
        assertEq(uint8(escrow.channelOf(id).status), uint8(ChannelEscrow.Status.Closed), "not closed at expiry");
    }

    function testCloseOnlyOnce() public {
        // ARRANGE
        uint256 id = _open();
        _close(id, 3e6);
        bytes memory sig = _sign(id, 5e6);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotOpen.selector, id));
        vm.prank(payee);
        escrow.close(id, 5e6, 5e6, sig);
    }

    function testCloseRefusesAnUnknownChannel() public {
        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotOpen.selector, 7));
        vm.prank(payee);
        escrow.close(7, 1, 1, "");
    }

    function testClosePaysEvenIfTheServiceWasDelistedSince() public {
        // ARRANGE: the buyer already received the calls it signed for
        uint256 id = _open();
        vm.prank(namer);
        directory.delist(NODE);

        // ACT
        _close(id, 3e6);

        // ASSERT
        assertEq(usdc.balanceOf(payee), 3e6 - 30_000, "delisting erased a debt");
    }

    /*//////////////////////////////////////////////////////////////
                                TIMEOUT
    //////////////////////////////////////////////////////////////*/

    function testTimeoutRefundsTheBuyerAfterExpiry() public {
        // ARRANGE
        uint256 id = _open();
        vm.warp(escrow.channelOf(id).expiresAt + 1);

        // ACT: anyone may call it; the money only goes to the buyer
        vm.expectEmit(true, false, false, true, address(escrow));
        emit ChannelEscrow.TimedOut(id, DEPOSIT);
        vm.prank(stranger);
        escrow.timeout(id);

        // ASSERT
        assertEq(usdc.balanceOf(buyer), 100e6, "buyer not refunded");
        assertEq(usdc.balanceOf(stranger), 0, "caller got money");
        assertEq(uint8(escrow.channelOf(id).status), uint8(ChannelEscrow.Status.TimedOut), "status");
    }

    function testTimeoutRefusesBeforeExpiry() public {
        // ARRANGE
        uint256 id = _open();
        uint256 expiresAt = escrow.channelOf(id).expiresAt;
        vm.warp(expiresAt);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotExpired.selector, expiresAt));
        escrow.timeout(id);
    }

    function testTimeoutOnlyOnceAndNotAfterClose() public {
        // ARRANGE
        uint256 closed = _open();
        uint256 timedOut = _open();
        _close(closed, 1e6);
        vm.warp(block.timestamp + DURATION + 1);
        escrow.timeout(timedOut);

        // ACT / ASSERT
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotOpen.selector, closed));
        escrow.timeout(closed);

        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotOpen.selector, timedOut));
        escrow.timeout(timedOut);
    }

    /*//////////////////////////////////////////////////////////////
                                 ADMIN
    //////////////////////////////////////////////////////////////*/

    function testOwnerSetsFeeAndTreasury() public {
        // ACT
        vm.startPrank(owner);
        vm.expectEmit(false, false, false, true, address(escrow));
        emit ChannelEscrow.FeeSet(250);
        escrow.setFee(250);
        vm.expectEmit(true, false, false, false, address(escrow));
        emit ChannelEscrow.TreasurySet(stranger);
        escrow.setTreasury(stranger);
        vm.stopPrank();

        // ASSERT
        assertEq(escrow.getFeeBps(), 250, "fee");
        assertEq(escrow.getTreasury(), stranger, "treasury");
    }

    function testFeeAndTreasuryRules() public {
        // ACT / ASSERT
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__FeeTooHigh.selector, 500, 501));
        escrow.setFee(501);
        vm.expectRevert(ChannelEscrow.ChannelEscrow__ZeroAddress.selector);
        escrow.setTreasury(address(0));
        vm.stopPrank();
    }

    function testOnlyTheOwnerSetsFeeAndTreasury() public {
        // ACT / ASSERT
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        escrow.setFee(0);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        escrow.setTreasury(stranger);
        vm.stopPrank();
    }

    function testOwnershipMovesInTwoSteps() public {
        // ACT
        vm.prank(owner);
        escrow.transferOwnership(stranger);

        // ASSERT
        assertEq(escrow.owner(), owner, "moved before acceptance");
        vm.prank(stranger);
        escrow.acceptOwnership();
        assertEq(escrow.owner(), stranger, "not moved after acceptance");
    }

    /*//////////////////////////////////////////////////////////////
                                 VIEWS
    //////////////////////////////////////////////////////////////*/

    function testVoucherDigestIsEip712() public {
        // ARRANGE
        uint256 id = _open();
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Queue ChannelEscrow"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Voucher(uint256 channelId,bytes32 serviceNode,uint256 cumulativeAmount)"), id, NODE, 3e6
            )
        );

        // ACT / ASSERT
        assertEq(
            escrow.voucherDigest(id, 3e6), keccak256(abi.encodePacked("\x19\x01", domain, structHash)), "not EIP-712"
        );
    }

    function testSettlementOf() public view {
        // ACT
        (uint256 paid, uint256 fee, uint256 refund) = escrow.settlementOf(10e6, 4e6, 250);

        // ASSERT
        assertEq(paid, 4e6, "paid");
        assertEq(fee, 0.1e6, "fee");
        assertEq(refund, 6e6, "refund");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _open() internal returns (uint256) {
        vm.prank(buyer);
        return escrow.open(NODE, payee, DEPOSIT, DURATION);
    }

    function _close(uint256 id, uint256 owed) internal {
        bytes memory sig = _sign(id, owed);
        vm.prank(payee);
        escrow.close(id, owed, owed, sig);
    }

    function _sign(uint256 id, uint256 owed) internal view returns (bytes memory) {
        return _signWith(buyerKey, escrow.voucherDigest(id, owed));
    }

    function _signWith(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";

contract ChannelEscrowFuzzTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    string internal constant NAME = "llama-70b.alice.queue.eth";
    bytes32 internal constant NODE = 0x3465af7d3115e2ff3b9fbed8288b7d2766481563c8de9d164190ad6885adce22;
    uint256 internal constant MAX_DEPOSIT = 1e15; // a billion USDC

    ChannelEscrow internal escrow;
    QueueDirectory internal directory;
    MockUsdc internal usdc;

    address internal owner = makeAddr("owner");
    address internal treasury = makeAddr("treasury");
    address internal payee = makeAddr("aliceAccount");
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
        address namer = makeAddr("namer");
        directory = new QueueDirectory(owner, namer);
        vm.prank(namer);
        directory.list(NAME, payee, "", "");
        escrow = new ChannelEscrow(owner, IERC20(address(usdc)), directory, treasury, 0);

        vm.prank(buyer);
        usdc.approve(address(escrow), type(uint256).max);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    /// @dev Any deposit, any voucher, any allowed fee: every unit goes to exactly one of payee, treasury, buyer.
    function testFuzzCloseConservesTheDeposit(uint256 deposit, uint256 voucher, uint256 owed, uint16 feeBps) public {
        // ARRANGE: the payee claims `owed`, at most the voucher
        deposit = bound(deposit, 1, MAX_DEPOSIT);
        voucher = bound(voucher, 0, MAX_DEPOSIT * 2);
        owed = bound(owed, 0, voucher);
        feeBps = uint16(bound(feeBps, 0, escrow.MAX_FEE_BPS()));
        vm.prank(owner);
        escrow.setFee(feeBps);
        uint256 id = _open(deposit);

        // ACT
        bytes memory sig = _sign(buyerKey, escrow.voucherDigest(id, voucher));
        vm.prank(payee);
        escrow.close(id, voucher, owed, sig);

        // ASSERT
        uint256 paid = owed < deposit ? owed : deposit;
        uint256 fee = paid * feeBps / 10_000;
        assertEq(usdc.balanceOf(payee), paid - fee, "payee");
        assertEq(usdc.balanceOf(treasury), fee, "treasury");
        assertEq(usdc.balanceOf(buyer), deposit - paid, "buyer refund");
        assertEq(usdc.balanceOf(address(escrow)), 0, "escrow kept some");
        assertLe(fee * 10_000, paid * escrow.MAX_FEE_BPS(), "fee above the cap");
    }

    /// @dev No key but the buyer's can sign a voucher the escrow accepts.
    function testFuzzOnlyTheBuyersKeySigns(uint256 otherKey, uint256 owed) public {
        // ARRANGE
        otherKey = bound(otherKey, 1, SECP256K1_ORDER - 1);
        vm.assume(otherKey != buyerKey);
        owed = bound(owed, 1, 10e6);
        uint256 id = _open(10e6);
        bytes memory sig = _sign(otherKey, escrow.voucherDigest(id, owed));

        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(payee);
        escrow.close(id, owed, owed, sig);
    }

    /// @dev A voucher signed for one amount never settles a different one.
    function testFuzzVoucherAmountCannotBeChanged(uint256 signed, uint256 claimed) public {
        // ARRANGE
        signed = bound(signed, 0, 10e6);
        claimed = bound(claimed, 0, type(uint128).max);
        vm.assume(signed != claimed);
        uint256 id = _open(10e6);
        bytes memory sig = _sign(buyerKey, escrow.voucherDigest(id, signed));

        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(payee);
        escrow.close(id, claimed, claimed, sig);
    }

    /// @dev For any allowed duration, close works up to the expiry second and timeout only after it.
    function testFuzzExpiryIsASharpLine(uint256 duration, uint256 elapsed) public {
        // ARRANGE
        duration = bound(duration, escrow.MIN_DURATION(), escrow.MAX_DURATION());
        elapsed = bound(elapsed, 0, duration * 2);
        usdc.mint(buyer, 1e6);
        vm.prank(buyer);
        uint256 id = escrow.open(NODE, payee, 1e6, duration);
        vm.warp(block.timestamp + elapsed);

        // ACT / ASSERT
        if (elapsed <= duration) {
            vm.expectRevert(
                abi.encodeWithSelector(
                    ChannelEscrow.ChannelEscrow__NotExpired.selector, block.timestamp - elapsed + duration
                )
            );
            escrow.timeout(id);
            _closeFor(id, 1);
        } else {
            bytes memory sig = _sign(buyerKey, escrow.voucherDigest(id, 1));
            vm.expectRevert(
                abi.encodeWithSelector(
                    ChannelEscrow.ChannelEscrow__Expired.selector, block.timestamp - elapsed + duration
                )
            );
            vm.prank(payee);
            escrow.close(id, 1, 1, sig);
            escrow.timeout(id);
        }
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _open(uint256 deposit) internal returns (uint256) {
        usdc.mint(buyer, deposit);
        vm.prank(buyer);
        return escrow.open(NODE, payee, deposit, 1 days);
    }

    function _closeFor(uint256 id, uint256 owed) internal {
        bytes memory sig = _sign(buyerKey, escrow.voucherDigest(id, owed));
        vm.prank(payee);
        escrow.close(id, owed, owed, sig);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }
}

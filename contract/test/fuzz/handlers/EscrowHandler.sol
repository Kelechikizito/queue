// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev The only thing the invariant fuzzer calls. A few buyers open channels to two services, payees close
///      with signed vouchers, anyone times out, time moves. Every call is valid, so every call must succeed
///      (`fail_on_revert`). Ghost variables record what should be true.
contract EscrowHandler is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant BUYERS = 4;
    uint256 internal constant MAX_DEPOSIT = 1_000_000e6;

    ChannelEscrow internal immutable i_escrow;
    MockUsdc internal immutable i_usdc;

    bytes32[2] internal s_nodes;
    address[2] public s_payees;
    address[] public s_buyers;
    uint256[] internal s_buyerKeys;

    uint256[] public s_channels;
    mapping(uint256 channelId => ChannelEscrow.Status status) public s_status;

    uint256 public s_minted;
    uint256 public s_openDeposits;
    uint256 public s_paid; // fee included
    uint256 public s_fees;

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    constructor(ChannelEscrow escrow, MockUsdc usdc, bytes32[2] memory nodes, address[2] memory payees) {
        i_escrow = escrow;
        i_usdc = usdc;
        s_nodes = nodes;
        s_payees = payees;
        for (uint256 i; i < BUYERS; ++i) {
            (address buyer, uint256 key) = makeAddrAndKey(string.concat("buyer", vm.toString(i)));
            s_buyers.push(buyer);
            s_buyerKeys.push(key);
            vm.prank(buyer);
            usdc.approve(address(escrow), type(uint256).max);
        }
    }

    /*//////////////////////////////////////////////////////////////
                                ACTIONS
    //////////////////////////////////////////////////////////////*/

    function open(uint256 buyerSeed, uint256 serviceSeed, uint256 amount, uint256 duration) external {
        address buyer = s_buyers[buyerSeed % BUYERS];
        uint256 s = serviceSeed % 2;
        amount = bound(amount, 1, MAX_DEPOSIT);
        duration = bound(duration, i_escrow.MIN_DURATION(), i_escrow.MAX_DURATION());
        i_usdc.mint(buyer, amount);
        s_minted += amount;

        vm.prank(buyer);
        uint256 id = i_escrow.open(s_nodes[s], s_payees[s], amount, duration);

        s_channels.push(id);
        s_status[id] = ChannelEscrow.Status.Open;
        s_openDeposits += amount;
    }

    /// @dev The payee settles an open, unexpired channel with a voucher its buyer signed.
    function close(uint256 channelSeed, uint256 owed) external {
        (bool found, uint256 id) = _pick(channelSeed, true);
        if (!found) return;
        ChannelEscrow.Channel memory c = i_escrow.channelOf(id);
        owed = bound(owed, 0, c.deposit * 2);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(_keyOf(c.buyer), i_escrow.voucherDigest(id, owed));

        vm.prank(c.payee);
        i_escrow.close(id, owed, owed, abi.encodePacked(r, s, v));

        (uint256 paid, uint256 fee,) = i_escrow.settlementOf(c.deposit, owed, c.feeBps);
        s_status[id] = ChannelEscrow.Status.Closed;
        s_openDeposits -= c.deposit;
        s_paid += paid;
        s_fees += fee;
    }

    /// @dev Anyone times out an open, expired channel.
    function timeout(uint256 channelSeed) external {
        (bool found, uint256 id) = _pick(channelSeed, false);
        if (!found) return;
        uint256 deposit = i_escrow.channelOf(id).deposit;

        i_escrow.timeout(id);

        s_status[id] = ChannelEscrow.Status.TimedOut;
        s_openDeposits -= deposit;
    }

    function setFee(uint16 feeBps) external {
        vm.prank(i_escrow.owner());
        i_escrow.setFee(uint16(bound(feeBps, 0, i_escrow.MAX_FEE_BPS())));
    }

    function warp(uint256 seconds_) external {
        vm.warp(block.timestamp + bound(seconds_, 1, 10 days));
    }

    /*//////////////////////////////////////////////////////////////
                                 VIEWS
    //////////////////////////////////////////////////////////////*/

    function channelCount() external view returns (uint256) {
        return s_channels.length;
    }

    function buyerCount() external pure returns (uint256) {
        return BUYERS;
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev An open channel, starting from a random index: unexpired if `live`, expired otherwise.
    function _pick(uint256 seed, bool live) internal view returns (bool, uint256) {
        uint256 n = s_channels.length;
        for (uint256 i; i < n; ++i) {
            uint256 id = s_channels[(seed % n + i) % n];
            if (s_status[id] != ChannelEscrow.Status.Open) continue;
            bool expired = block.timestamp > i_escrow.channelOf(id).expiresAt;
            if (expired != live) return (true, id);
        }
        return (false, 0);
    }

    function _keyOf(address buyer) internal view returns (uint256) {
        for (uint256 i; i < BUYERS; ++i) {
            if (s_buyers[i] == buyer) return s_buyerKeys[i];
        }
        revert("unknown buyer");
    }
}

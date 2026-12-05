// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {EscrowHandler} from "test/fuzz/handlers/EscrowHandler.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev After any sequence of opens, closes, timeouts, fee changes and time passing, these stay true.
contract ChannelEscrowInvariantTest is StdInvariant, Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);

    ChannelEscrow internal escrow;
    MockUsdc internal usdc;
    EscrowHandler internal handler;
    address internal treasury = makeAddr("treasury");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        usdc = new MockUsdc();
        address namer = makeAddr("namer");
        QueueDirectory directory = new QueueDirectory(makeAddr("owner"), namer);
        address[2] memory payees = [makeAddr("aliceAccount"), makeAddr("bobAccount")];
        vm.startPrank(namer);
        directory.list("llama-70b.alice.queue.eth", payees[0], "", "");
        directory.list("research.bob.queue.eth", payees[1], "", "");
        vm.stopPrank();
        bytes32[2] memory nodes = [
            bytes32(0x3465af7d3115e2ff3b9fbed8288b7d2766481563c8de9d164190ad6885adce22), // cast namehash
            directory.nodeOf(2)
        ];

        escrow = new ChannelEscrow(address(this), IERC20(address(usdc)), directory, treasury, 100);
        handler = new EscrowHandler(escrow, usdc, nodes, payees);
        escrow.transferOwnership(address(handler));
        vm.prank(address(handler));
        escrow.acceptOwnership();

        targetContract(address(handler));
    }

    /*//////////////////////////////////////////////////////////////
                               INVARIANTS
    //////////////////////////////////////////////////////////////*/

    /// @dev The escrow holds exactly the deposits of open channels: nothing stuck, nothing missing.
    function invariantHeldUsdcEqualsOpenDeposits() public view {
        assertEq(usdc.balanceOf(address(escrow)), handler.s_openDeposits(), "held USDC differs from open deposits");

        uint256 sum;
        for (uint256 i; i < handler.channelCount(); ++i) {
            ChannelEscrow.Channel memory c = escrow.channelOf(handler.s_channels(i));
            if (c.status == ChannelEscrow.Status.Open) sum += c.deposit;
        }
        assertEq(sum, usdc.balanceOf(address(escrow)), "open channels don't add up to the USDC held");
    }

    /// @dev No USDC is created or lost: everything minted to buyers sits with a buyer, a payee, the treasury or
    ///      the escrow.
    function invariantUsdcIsConserved() public view {
        uint256 total = usdc.balanceOf(address(escrow)) + usdc.balanceOf(treasury) + usdc.balanceOf(handler.s_payees(0))
            + usdc.balanceOf(handler.s_payees(1));
        for (uint256 i; i < handler.buyerCount(); ++i) {
            total += usdc.balanceOf(handler.s_buyers(i));
        }
        assertEq(total, handler.s_minted(), "USDC created or lost");
    }

    /// @dev Payees got exactly what vouchers settled minus fees; the treasury exactly the fees, never above 5%.
    function invariantPayoutsMatchSettlements() public view {
        uint256 payees = usdc.balanceOf(handler.s_payees(0)) + usdc.balanceOf(handler.s_payees(1));
        assertEq(payees, handler.s_paid() - handler.s_fees(), "payees paid the wrong total");
        assertEq(usdc.balanceOf(treasury), handler.s_fees(), "treasury got the wrong fees");
        assertLe(handler.s_fees() * escrow.BPS(), handler.s_paid() * escrow.MAX_FEE_BPS(), "fees above the cap");
    }

    /// @dev Each channel ends at most once, the way the handler saw it end; ids are one per open, in order.
    function invariantStatusesMatch() public view {
        for (uint256 i; i < handler.channelCount(); ++i) {
            uint256 id = handler.s_channels(i);
            assertEq(id, i + 1, "channel ids not 1, 2, 3 in order");
            assertEq(uint8(escrow.channelOf(id).status), uint8(handler.s_status(id)), "a status moved on its own");
        }
        assertEq(escrow.getNextChannelId(), handler.channelCount() + 1, "next id");
    }
}

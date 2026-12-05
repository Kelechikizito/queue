// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev The paid loop's on-chain half, with both sides as `AgentAccount`s that act only on PQ-signed calls:
///      bob's agent approves and opens a channel to `llama-70b.alice.queue.eth`, signs running-total vouchers,
///      and alice's agent settles with the newest. The relayer carries every call and can forge none.
/// @dev The mock verifier stands in for SLH-DSA; the real-signature voucher path is `ChannelVoucherNobleTest`.
contract ChannelPaymentTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    bytes internal constant CTX_EXECUTE = "queue/agent-account/execute/v1";
    bytes internal constant CTX_ERC1271 = "queue/agent-account/erc1271/v1";
    bytes internal constant BOB_PK = hex"b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0";
    bytes internal constant ALICE_PK = hex"a11ce0a11ce0a11ce0a11ce0a11ce0a11ce0a11ce0a11ce0a11ce0a11ce0a11c";

    string internal constant NAME = "llama-70b.alice.queue.eth";
    bytes32 internal constant NODE = 0x3465af7d3115e2ff3b9fbed8288b7d2766481563c8de9d164190ad6885adce22;
    uint256 internal constant DEPOSIT = 10e6;
    uint256 internal constant PRICE_PER_CALL = 0.002e6;

    MockStepVerifier internal verifier;
    MockUsdc internal usdc;
    QueueDirectory internal directory;
    ChannelEscrow internal escrow;
    AgentAccount internal bob; // the buyer
    AgentAccount internal alice; // the provider

    address internal relayer = makeAddr("relayer");
    address internal treasury = makeAddr("treasury");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        verifier = new MockStepVerifier();
        usdc = new MockUsdc();
        SlhDsaStepVerifier v = SlhDsaStepVerifier(address(verifier));
        // Both accounts know the escrow, made after them (the directory must list alice first): bob, alice,
        // directory, escrow.
        address escrowAt = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 3);
        bob = new AgentAccount(
            v,
            BOB_PK,
            address(usdc),
            IIdentityRegistry(address(0)),
            "",
            escrowAt,
            Policies.unlimited(),
            Policies.noGuardian()
        );
        alice = new AgentAccount(
            v,
            ALICE_PK,
            address(usdc),
            IIdentityRegistry(address(0)),
            "",
            escrowAt,
            Policies.unlimited(),
            Policies.noGuardian()
        );

        address namer = makeAddr("namer");
        directory = new QueueDirectory(makeAddr("owner"), namer);
        vm.prank(namer);
        directory.list(NAME, address(alice), "Llama 3.3 70B", "https://alice.example/x402");
        escrow = new ChannelEscrow(makeAddr("owner"), IERC20(address(usdc)), directory, treasury, 100);
        assertEq(address(escrow), escrowAt, "escrow not where the accounts expect it");

        usdc.mint(address(bob), 50e6);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testPaidLoopBetweenTwoPostQuantumAgents() public {
        // ACT 1: bob's PQ key approves the escrow and opens a 10 USDC channel to alice's service
        _bobCalls(address(usdc), abi.encodeCall(IERC20.approve, (address(escrow), type(uint256).max)));
        bytes memory opened =
            _bobCalls(address(escrow), abi.encodeCall(ChannelEscrow.open, (NODE, address(alice), DEPOSIT, 1 days)));
        uint256 id = abi.decode(opened, (uint256));

        // ACT 2: 1,500 calls off-chain. bob signs running totals ahead of use; only the last one is ever checked
        //        on-chain (in steps, by the relayer)
        uint256 owed = 1_500 * PRICE_PER_CALL;
        verifier.markVerified(BOB_PK, CTX_ERC1271, abi.encodePacked(escrow.voucherDigest(id, owed)));

        // ACT 3: alice's PQ key settles
        _aliceCalls(address(escrow), abi.encodeCall(ChannelEscrow.close, (id, owed, owed, "")));

        // ASSERT: 3 USDC used, 1% fee, 7 back to bob
        assertEq(usdc.balanceOf(address(alice)), owed - owed / 100, "alice's account not paid");
        assertEq(usdc.balanceOf(treasury), owed / 100, "fee");
        assertEq(usdc.balanceOf(address(bob)), 50e6 - owed, "bob's refund");
        assertEq(uint8(escrow.channelOf(id).status), uint8(ChannelEscrow.Status.Closed), "not closed");
        assertEq(escrow.channelOf(id).buyer, address(bob), "buyer is not bob's account");
    }

    function testTheRelayerCannotSettleForAlice() public {
        // ARRANGE: an open channel and a checked voucher
        uint256 id = _openAsBob();
        verifier.markVerified(BOB_PK, CTX_ERC1271, abi.encodePacked(escrow.voucherDigest(id, 3e6)));

        // ACT / ASSERT: only alice's account is the payee, and it moves only on alice's PQ key
        vm.expectRevert(abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__NotPayee.selector, address(alice)));
        vm.prank(relayer);
        escrow.close(id, 3e6, 3e6, "");

        bytes memory data = abi.encodeCall(ChannelEscrow.close, (id, 3e6, 3e6, ""));
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__NotSigned.selector, alice.messageOf(0, address(escrow), 0, data)
            )
        );
        vm.prank(relayer);
        alice.execute(address(escrow), 0, data, 0);
    }

    function testAliceCannotSettleWithAVoucherBobNeverSigned() public {
        // ARRANGE: bob's key signed 3 USDC; alice claims the whole deposit
        uint256 id = _openAsBob();
        verifier.markVerified(BOB_PK, CTX_ERC1271, abi.encodePacked(escrow.voucherDigest(id, 3e6)));
        bytes memory data = abi.encodeCall(ChannelEscrow.close, (id, DEPOSIT, DEPOSIT, ""));
        verifier.markVerified(ALICE_PK, CTX_EXECUTE, abi.encodePacked(alice.messageOf(0, address(escrow), 0, data)));

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__CallFailed.selector,
                abi.encodeWithSelector(ChannelEscrow.ChannelEscrow__BadVoucher.selector)
            )
        );
        vm.prank(relayer);
        alice.execute(address(escrow), 0, data, 0);
    }

    function testAnExecuteSignatureIsNotAVoucher() public {
        // ARRANGE: the voucher digest was signed under CTX_EXECUTE (as if it were a call), not CTX_ERC1271
        uint256 id = _openAsBob();
        verifier.markVerified(BOB_PK, CTX_EXECUTE, abi.encodePacked(escrow.voucherDigest(id, 3e6)));

        // ACT / ASSERT
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(address(alice));
        escrow.close(id, 3e6, 3e6, "");
    }

    function testBobGetsEverythingBackIfAliceNeverSettles() public {
        // ARRANGE
        uint256 id = _openAsBob();
        vm.warp(block.timestamp + 1 days + 1);

        // ACT: the relayer (anyone) times it out; no PQ signature needed, the money only goes to bob
        vm.prank(relayer);
        escrow.timeout(id);

        // ASSERT
        assertEq(usdc.balanceOf(address(bob)), 50e6, "bob not refunded");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _openAsBob() internal returns (uint256) {
        _bobCalls(address(usdc), abi.encodeCall(IERC20.approve, (address(escrow), type(uint256).max)));
        return abi.decode(
            _bobCalls(address(escrow), abi.encodeCall(ChannelEscrow.open, (NODE, address(alice), DEPOSIT, 1 days))),
            (uint256)
        );
    }

    function _bobCalls(address target, bytes memory data) internal returns (bytes memory) {
        return _signedCall(bob, BOB_PK, target, data);
    }

    function _aliceCalls(address target, bytes memory data) internal returns (bytes memory) {
        return _signedCall(alice, ALICE_PK, target, data);
    }

    /// @dev The account's PQ key "signs" the call (mock verifier), then the relayer carries it.
    function _signedCall(AgentAccount account, bytes memory pk, address target, bytes memory data)
        internal
        returns (bytes memory)
    {
        uint256 nonce = account.getNonce();
        verifier.markVerified(pk, CTX_EXECUTE, abi.encodePacked(account.messageOf(nonce, target, 0, data)));
        vm.prank(relayer);
        return account.execute(target, 0, data, nonce);
    }
}

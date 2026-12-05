// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev A post-quantum voucher, end to end, with the real step verifier and a real SLH-DSA signature from our JS
///      code (`agents/src/channel/voucher.ts`): the buyer's `AgentAccount` opens a channel, its key signs
///      "3 USDC on channel 1", the signature is checked in steps, and the payee settles through ERC-1271.
/// @dev The voucher names this test's escrow address. If `setUp` changes, regenerate with the command
///      `testFixtureIsForThisEscrow` prints.
contract ChannelVoucherNobleTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant FIXTURE = "test/fixtures/noble-voucher.json";
    address internal constant HTS = address(0x167);
    uint256 internal constant HEAD = 2_928;
    uint256 internal constant LAYER = 704;
    bytes internal constant CTX_ERC1271 = "queue/agent-account/erc1271/v1";

    string internal constant NAME = "llama-70b.alice.queue.eth";
    uint256 internal constant DEPOSIT = 10e6;

    SlhDsaStepVerifier internal verifier;
    MockUsdc internal usdc;
    QueueDirectory internal directory;
    ChannelEscrow internal escrow;
    AgentAccount internal buyer;

    string internal json;
    bytes internal pk;
    bytes32 internal node;
    uint256 internal owed;

    address internal payee = makeAddr("aliceAccount");
    address internal treasury = makeAddr("treasury");
    address internal relayer = makeAddr("relayer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        verifier = new SlhDsaStepVerifier();
        usdc = new MockUsdc();
        address namer = makeAddr("namer");
        directory = new QueueDirectory(makeAddr("owner"), namer);
        vm.prank(namer);
        directory.list(NAME, payee, "", "");
        escrow = new ChannelEscrow(makeAddr("owner"), IERC20(address(usdc)), directory, treasury, 100);

        json = vm.readFile(FIXTURE);
        pk = vm.parseJsonBytes(json, ".pk");
        node = vm.parseJsonBytes32(json, ".serviceNode");
        owed = vm.parseJsonUint(json, ".cumulativeAmount");

        buyer = new AgentAccount(
            verifier,
            pk,
            address(usdc),
            IIdentityRegistry(address(0)),
            "",
            address(escrow),
            Policies.unlimited(),
            Policies.noGuardian()
        );
        usdc.mint(address(buyer), DEPOSIT);
        // The buyer's own calls (approve, open) are PQ-signed `execute`s, covered by ChannelPaymentTest.
        vm.startPrank(address(buyer));
        usdc.approve(address(escrow), DEPOSIT);
        escrow.open(node, payee, DEPOSIT, 1 days);
        vm.stopPrank();
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFixtureIsForThisEscrow() public view {
        // ASSERT
        assertEq(
            vm.parseJsonAddress(json, ".escrow"),
            address(escrow),
            string.concat(
                "fixture signed for another escrow; regenerate: cd agents && node src/channel/writeVoucherFixture.ts ",
                vm.toString(address(escrow))
            )
        );
    }

    function testJsDigestMatchesTheContract() public view {
        // ASSERT
        assertEq(node, keccak256(abi.encode(_queueEth(), keccak256("llama-70b"))), "JS namehash differs");
        assertEq(
            escrow.voucherDigest(vm.parseJsonUint(json, ".channelId"), owed),
            vm.parseJsonBytes32(json, ".digest"),
            "JS voucher digest differs from voucherDigest"
        );
    }

    function testPostQuantumVoucherSettles() public {
        // ARRANGE: the relayer checks the buyer's SLH-DSA signature in steps
        vm.startPrank(relayer);
        SlhDsaStepVerifier.Status status = _verifyInSteps(vm.parseJsonBytes32(json, ".digest"));
        vm.stopPrank();

        // ACT: the payee settles; the escrow asks the buyer's account (ERC-1271), so no signature is passed
        vm.prank(payee);
        escrow.close(1, owed, owed, "");

        // ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "real voucher signature not verified");
        assertEq(usdc.balanceOf(payee), owed - owed / 100, "payee: 3 USDC minus 1%");
        assertEq(usdc.balanceOf(treasury), owed / 100, "treasury: 1%");
        assertEq(usdc.balanceOf(address(buyer)), DEPOSIT - owed, "buyer: 7 USDC back");
    }

    function testUncheckedVoucherIsRefused() public {
        // ACT / ASSERT: the signature exists off-chain but nobody ran it through the verifier
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(payee);
        escrow.close(1, owed, owed, "");
    }

    function testCheckedVoucherCannotBeRaised() public {
        // ARRANGE
        _verifyInSteps(vm.parseJsonBytes32(json, ".digest"));

        // ACT / ASSERT: verified for 3 USDC, claimed 4
        vm.expectRevert(ChannelEscrow.ChannelEscrow__BadVoucher.selector);
        vm.prank(payee);
        escrow.close(1, owed + 1e6, owed + 1e6, "");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _verifyInSteps(bytes32 digest) internal returns (SlhDsaStepVerifier.Status status) {
        bytes memory sig = vm.parseJsonBytes(json, ".sig");
        uint256[] memory layers = vm.parseJsonUintArray(json, ".layers");
        uint256 cut = HEAD + layers[0] * LAYER;
        bytes32 jobId;
        (jobId, status) =
            verifier.start(pk, abi.encodePacked(digest), CTX_ERC1271, _slice(sig, 0, cut), uint8(layers[0]));
        for (uint256 s = 1; s < layers.length; ++s) {
            status = verifier.resume(jobId, pk, _slice(sig, cut, layers[s] * LAYER), uint8(layers[s]));
            cut += layers[s] * LAYER;
        }
    }

    function _slice(bytes memory data, uint256 from, uint256 length) internal pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; ++i) {
            out[i] = data[from + i];
        }
    }

    /// @dev namehash("alice.queue.eth"), built up from the root.
    function _queueEth() internal pure returns (bytes32 n) {
        n = keccak256(abi.encode(bytes32(0), keccak256("eth")));
        n = keccak256(abi.encode(n, keccak256("queue")));
        n = keccak256(abi.encode(n, keccak256("alice")));
    }
}

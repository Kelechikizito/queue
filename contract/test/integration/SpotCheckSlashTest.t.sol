// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {BondManager} from "src/BondManager.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {QueueDirectory} from "src/QueueDirectory.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev A dishonest provider caught, with a real SLH-DSA receipt signature from our JS code
///      (`agents/src/provider/receipt.ts`) and the real step verifier: carol is created through the factory with a
///      bond, a buyer opens a channel to her, she answers "5" to "What is 2 + 2?" and signs a receipt for it.
///      The spot-checker's re-run says "4". It checks her receipt signature in steps and slashes her bond: the
///      buyer gets back what it paid, the treasury the rest.
/// @dev The receipt names this test's escrow address. If `setUp` changes, regenerate with the command
///      `testFixtureIsForThisEscrow` prints.
contract SpotCheckSlashTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant FIXTURE = "test/fixtures/noble-receipt.json";
    uint256 internal constant HEAD = 2_928;
    uint256 internal constant LAYER = 704;
    string internal constant NAME = "llama-70b.carol.queue.eth";
    uint256 internal constant BOND = 5e6;

    SlhDsaStepVerifier internal verifier;
    MockUsdc internal usdc;
    ChannelEscrow internal escrow;
    BondManager internal bonds;
    AgentAccount internal carol;

    string internal json;
    bytes internal pk;

    address internal buyer = makeAddr("buyer");
    address internal treasury = makeAddr("treasury");
    address internal spotChecker = makeAddr("spotChecker");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));
        json = vm.readFile(FIXTURE);
        pk = vm.parseJsonBytes(json, ".pk");

        verifier = new SlhDsaStepVerifier();
        usdc = new MockUsdc();
        address namer = makeAddr("namer");
        QueueDirectory directory = new QueueDirectory(makeAddr("owner"), namer);
        escrow = new ChannelEscrow(makeAddr("owner"), IERC20(address(usdc)), directory, treasury, 100);
        AgentFactory factory = new AgentFactory(
            verifier,
            IIdentityRegistry(address(new MockIdentityRegistry())),
            address(usdc),
            address(escrow),
            1e6,
            address(this)
        );
        bonds = factory.I_BOND_MANAGER();
        bonds.setSpotChecker(spotChecker);

        // carol's operator creates her agent with a 5 USDC bond, and the Namer lists her service
        address operator = makeAddr("carolOperator");
        usdc.mint(operator, BOND);
        vm.startPrank(operator);
        usdc.approve(address(bonds), BOND);
        carol = factory.create(pk, "", BOND, Policies.unlimited(), Policies.noGuardian());
        vm.stopPrank();
        vm.prank(namer);
        directory.list(NAME, address(carol), "", "");

        // a buyer opens channel 1 to her service
        usdc.mint(buyer, 10e6);
        vm.startPrank(buyer);
        usdc.approve(address(escrow), 10e6);
        escrow.open(vm.parseJsonBytes32(json, ".serviceNode"), address(carol), 10e6, 1 days);
        vm.stopPrank();
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFixtureIsForThisEscrow() public view {
        // ACT / ASSERT
        assertEq(
            vm.parseJsonAddress(json, ".escrow"),
            address(escrow),
            string.concat(
                "fixture signed for another escrow; regenerate: cd agents && node src/spotcheck/writeReceiptFixture.ts ",
                vm.toString(address(escrow))
            )
        );
    }

    function testJsDigestMatchesTheContract() public view {
        // ACT / ASSERT
        assertEq(bonds.receiptDigest(_receipt()), vm.parseJsonBytes32(json, ".digest"), "JS and Solidity differ");
    }

    function testCaughtLyingCarolLosesHerBond() public {
        // ARRANGE: the spot-checker checks carol's receipt signature in steps
        BondManager.Receipt memory receipt = _receipt();
        SlhDsaStepVerifier.Status status = _verifyInSteps(bonds.receiptDigest(receipt));
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "carol's real signature not verified");

        // ACT: its re-run said "4"
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, vm.parseJsonBytes32(json, ".truthHash"));

        // ASSERT
        assertEq(bonds.bondOf(address(carol)), 0, "carol kept her bond");
        assertEq(usdc.balanceOf(buyer), 2e6, "the buyer was not paid back what it paid");
        assertEq(usdc.balanceOf(treasury), BOND - 2e6, "the treasury did not get the rest");
    }

    function testATamperedReceiptSignatureSlashesNothing() public {
        // ARRANGE
        BondManager.Receipt memory receipt = _receipt();
        bytes32 digest = bonds.receiptDigest(receipt);
        bytes memory sig = vm.parseJsonBytes(json, ".sig");
        sig[7_800] ^= 0x01;
        SlhDsaStepVerifier.Status status = _verifyInSteps(digest, sig);

        // ACT / ASSERT
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Rejected), "tampered signature verified");
        vm.expectRevert(abi.encodeWithSelector(BondManager.BondManager__ReceiptNotSigned.selector, digest));
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, vm.parseJsonBytes32(json, ".truthHash"));
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _receipt() internal view returns (BondManager.Receipt memory) {
        return BondManager.Receipt({
            channelId: vm.parseJsonUint(json, ".channelId"),
            serviceNode: vm.parseJsonBytes32(json, ".serviceNode"),
            requestHash: vm.parseJsonBytes32(json, ".requestHash"),
            outputHash: vm.parseJsonBytes32(json, ".outputHash"),
            modelHash: vm.parseJsonBytes32(json, ".modelHash"),
            cumulativeAmount: vm.parseJsonUint(json, ".cumulativeAmount")
        });
    }

    function _verifyInSteps(bytes32 digest) internal returns (SlhDsaStepVerifier.Status) {
        return _verifyInSteps(digest, vm.parseJsonBytes(json, ".sig"));
    }

    /// @dev What the spot-checker has the relayer do before `slash`: `start`, then `resume` until done.
    function _verifyInSteps(bytes32 digest, bytes memory sig) internal returns (SlhDsaStepVerifier.Status status) {
        uint256[] memory layers = vm.parseJsonUintArray(json, ".layers");
        uint256 cut = HEAD + layers[0] * LAYER;
        bytes32 jobId;
        (jobId, status) =
            verifier.start(pk, abi.encodePacked(digest), bonds.CTX_RECEIPT(), _slice(sig, 0, cut), uint8(layers[0]));
        for (uint256 s = 1; s < layers.length && status == SlhDsaStepVerifier.Status.InProgress; ++s) {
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
}

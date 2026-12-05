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
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";
import {Policies} from "test/utils/Policies.sol";

/// @dev For any bond and any amount a receipt says was paid, slashing splits the whole bond and loses nothing.
contract BondManagerFuzzTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes internal constant PK = hex"ca401ca401ca401ca401ca401ca401ca401ca401ca401ca401ca401ca401ca40";
    string internal constant NAME = "llama-70b.carol.queue.eth";
    uint256 internal constant BOND = 5e6;
    uint256 internal constant MAX = 1_000_000e6;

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
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFuzzSlashSplitsTheWholeBond(uint256 paid, bool onAChannel) public {
        // ARRANGE
        paid = bound(paid, 0, MAX);
        uint256 channelId = onAChannel ? _openChannelToCarol() : uint256(keccak256(abi.encode(paid)));
        BondManager.Receipt memory receipt = _receipt(channelId, paid);
        _signed(receipt);

        // ACT
        vm.prank(spotChecker);
        bonds.slash(address(carol), receipt, keccak256("truth"));

        // ASSERT
        uint256 toBuyer = onAChannel ? (paid < BOND ? paid : BOND) : 0;
        assertEq(usdc.balanceOf(buyer), toBuyer, "buyer's share");
        assertEq(usdc.balanceOf(treasury), BOND - toBuyer, "treasury's share");
        assertEq(usdc.balanceOf(address(bonds)), 0, "bond manager kept some");
    }

    function testFuzzAnyChangeToASignedReceiptIsNotSigned(uint256 cumulativeAmount, bytes32 outputHash) public {
        // ARRANGE: carol signed one receipt; the spot-checker submits it with a different amount or output
        BondManager.Receipt memory signedReceipt = _receipt(1, 2e6);
        _signed(signedReceipt);
        BondManager.Receipt memory sent = _receipt(1, cumulativeAmount);
        sent.outputHash = outputHash;
        vm.assume(cumulativeAmount != 2e6 || outputHash != signedReceipt.outputHash);
        vm.assume(outputHash != keccak256("truth"));

        // ACT / ASSERT
        vm.expectRevert(
            abi.encodeWithSelector(BondManager.BondManager__ReceiptNotSigned.selector, bonds.receiptDigest(sent))
        );
        vm.prank(spotChecker);
        bonds.slash(address(carol), sent, keccak256("truth"));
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

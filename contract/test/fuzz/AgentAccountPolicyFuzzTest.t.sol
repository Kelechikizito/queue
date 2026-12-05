// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {ChannelEscrow} from "src/ChannelEscrow.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts, MockStepVerifier} from "test/utils/AccountMocks.sol";
import {MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev The policy's rules for any amounts and any calls. `checkPolicy` is what `execute` acts on.
contract AgentAccountPolicyFuzzTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    bytes internal constant PK = hex"00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100";
    address internal constant ESCROW = address(0xE5C);
    uint64 internal constant MAX_CHANNEL = 10e6;
    uint64 internal constant DAILY = 25e6;
    uint64 internal constant MAX_APPROVAL = 2e6;

    AgentAccount internal account;
    MockStepVerifier internal verifier;
    MockUsdc internal usdc;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(address(0x167), type(MockHts).runtimeCode);
        vm.store(address(0x167), bytes32(0), bytes32(uint256(22)));
        verifier = new MockStepVerifier();
        usdc = new MockUsdc();
        account = new AgentAccount(
            SlhDsaStepVerifier(address(verifier)),
            PK,
            address(usdc),
            IIdentityRegistry(address(0)),
            "",
            ESCROW,
            AgentAccount.Policy({maxChannel: MAX_CHANNEL, dailyLimit: DAILY, maxApproval: MAX_APPROVAL}),
            AgentAccount.Guardian({x: bytes32(0), y: bytes32(0)})
        );
        usdc.mint(address(account), 1_000e6);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFuzzSecondTransferRunsOnlyIfBothFitTheDay(uint256 first, uint256 second) public {
        // ARRANGE
        first = bound(first, 0, DAILY);
        second = bound(second, 0, 1_000e6 - first);
        _execute(address(usdc), abi.encodeCall(IERC20.transfer, (address(1), first)));

        // ACT
        bytes memory result = _execute(address(usdc), abi.encodeCall(IERC20.transfer, (address(1), second)));

        // ASSERT
        bool fits = first + second <= DAILY;
        assertEq(result.length != 0, fits, "ran when it should be held, or the other way");
        assertEq(usdc.balanceOf(address(1)), fits ? first + second : first, "wrong amount left");
    }

    function testFuzzChannelIsHeldOverTheCapOrTheDay(uint256 amount) public view {
        // ARRANGE
        amount = bound(amount, 0, type(uint64).max);
        bytes memory data = abi.encodeCall(ChannelEscrow.open, (bytes32(0), address(2), amount, 1 days));

        // ACT
        (AgentAccount.Hold reason, uint256 spend) = account.checkPolicy(ESCROW, 0, data);

        // ASSERT
        assertEq(spend, amount, "spend is not the deposit");
        AgentAccount.Hold expected = amount > MAX_CHANNEL ? AgentAccount.Hold.OverChannelCap : AgentAccount.Hold.None;
        assertEq(uint8(reason), uint8(expected), "wrong verdict for a channel");
    }

    function testFuzzApprovalIsHeldOnlyOverTheCapUnlessToTheEscrow(address spender, uint256 amount) public view {
        // ACT
        (AgentAccount.Hold reason,) =
            account.checkPolicy(address(usdc), 0, abi.encodeCall(IERC20.approve, (spender, amount)));

        // ASSERT
        bool runs = spender == ESCROW || amount <= MAX_APPROVAL;
        assertEq(reason == AgentAccount.Hold.None, runs, "wrong verdict for an approval");
    }

    function testFuzzLooseningAnyLimitIsHeld(uint64 maxChannel, uint64 dailyLimit, uint64 maxApproval) public view {
        // ARRANGE
        AgentAccount.Policy memory next =
            AgentAccount.Policy({maxChannel: maxChannel, dailyLimit: dailyLimit, maxApproval: maxApproval});

        // ACT
        (AgentAccount.Hold reason,) =
            account.checkPolicy(address(account), 0, abi.encodeCall(AgentAccount.setPolicy, (next)));

        // ASSERT
        bool tighter = maxChannel <= MAX_CHANNEL && dailyLimit <= DAILY && maxApproval <= MAX_APPROVAL;
        AgentAccount.Hold expected = tighter ? AgentAccount.Hold.None : AgentAccount.Hold.LoosensPolicy;
        assertEq(uint8(reason), uint8(expected), "wrong verdict for a policy change");
    }

    function testFuzzAnyHbarIsHeld(address target, uint256 value, bytes calldata data) public view {
        // ARRANGE
        vm.assume(value != 0);

        // ACT
        (AgentAccount.Hold reason,) = account.checkPolicy(target, value, data);

        // ASSERT
        assertEq(uint8(reason), uint8(AgentAccount.Hold.SendsHbar), "HBAR not held");
    }

    function testFuzzAnyCallToAnUnknownContractIsHeld(address target, bytes calldata data) public view {
        // ARRANGE
        vm.assume(target != address(usdc) && target != ESCROW && target != address(account));

        // ACT
        (AgentAccount.Hold reason,) = account.checkPolicy(target, 0, data);

        // ASSERT
        assertEq(uint8(reason), uint8(AgentAccount.Hold.UnknownCall), "unknown call not held");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _execute(address target, bytes memory data) internal returns (bytes memory) {
        uint256 nonce = account.getNonce();
        verifier.markVerified(PK, account.CTX_EXECUTE(), abi.encodePacked(account.messageOf(nonce, target, 0, data)));
        return account.execute(target, 0, data, nonce);
    }
}

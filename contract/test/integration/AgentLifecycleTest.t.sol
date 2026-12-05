// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {AgentAccount} from "src/AgentAccount.sol";
import {AgentFactory} from "src/AgentFactory.sol";
import {BondManager} from "src/BondManager.sol";
import {SlhDsaStepVerifier} from "src/crypto/SlhDsaStepVerifier.sol";
import {IIdentityRegistry} from "src/interfaces/IIdentityRegistry.sol";
import {MockHts} from "test/utils/AccountMocks.sol";
import {Policies} from "test/utils/Policies.sol";
import {MockIdentityRegistry, MockUsdc} from "test/utils/FactoryMocks.sol";

/// @dev An operator's whole start, with the real step verifier and a real SLH-DSA signature from our JS code:
///      create through the factory → ERC-8004 entry and bond → the account is paid → a signed `execute` sends
///      USDC → the same call again is refused.
/// @dev The signature is for the exact account this test creates. If `setUp` changes, the account address
///      changes: regenerate with the command `testFixtureIsForThisAccount` prints.
contract AgentLifecycleTest is Test {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    string internal constant FIXTURE = "test/fixtures/noble-lifecycle.json";
    address internal constant HTS = address(0x167);
    uint256 internal constant HEAD = 2_928;
    uint256 internal constant LAYER = 704;

    uint256 internal constant MIN_BOND = 1e6;
    uint256 internal constant BOND = 5e6;
    uint256 internal constant PAYMENT = 2e6;
    string internal constant URI = "https://queue.example/agents/alice.json";

    SlhDsaStepVerifier internal verifier;
    MockIdentityRegistry internal registry;
    MockUsdc internal usdc;
    AgentFactory internal factory;
    BondManager internal bonds;

    string internal json;
    bytes internal pk;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal relayer = makeAddr("relayer");

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        vm.etch(HTS, type(MockHts).runtimeCode);
        vm.store(HTS, bytes32(0), bytes32(uint256(22)));

        verifier = new SlhDsaStepVerifier();
        registry = new MockIdentityRegistry();
        usdc = new MockUsdc();
        factory = new AgentFactory(
            verifier, IIdentityRegistry(address(registry)), address(usdc), makeAddr("escrow"), MIN_BOND, address(this)
        );
        bonds = factory.I_BOND_MANAGER();

        json = vm.readFile(FIXTURE);
        pk = vm.parseJsonBytes(json, ".pk");

        usdc.mint(alice, 100e6);
        vm.prank(alice);
        usdc.approve(address(bonds), BOND);
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    /// @dev The fixture is a real signature over a message that names the account's CREATE2 address, which
    ///      depends on AgentAccount's bytecode. `forge coverage` compiles without the optimizer, so the account
    ///      lands elsewhere and the signature no longer matches. Skipped under coverage; checked by `forge test`.
    function testFixtureIsForThisAccount() public {
        // ARRANGE
        _skipUnderCoverage();
        address expected = factory.accountOf(alice, pk, URI, Policies.unlimited(), Policies.noGuardian());

        // ACT / ASSERT
        assertEq(
            vm.parseJsonAddress(json, ".account"),
            expected,
            string.concat(
                "fixture signed for another account; regenerate: cd agents && node src/account/writeLifecycleFixture.ts ",
                vm.toString(expected),
                " ",
                vm.toString(address(usdc)),
                " ",
                vm.toString(bob)
            )
        );
    }

    /// @dev Skipped under coverage for the same reason as `testFixtureIsForThisAccount`.
    function testOperatorLifecycle() public {
        _skipUnderCoverage();

        // ARRANGE: alice creates her agent
        vm.prank(alice);
        AgentAccount account = factory.create(pk, URI, BOND, Policies.unlimited(), Policies.noGuardian());
        usdc.mint(address(account), 10e6);

        bytes memory data = vm.parseJsonBytes(json, ".data");
        bytes32 message = vm.parseJsonBytes32(json, ".message");

        // ASSERT: one call gave her an ERC-8004 entry and a bond
        assertEq(registry.ownerOf(account.I_AGENT_ID()), address(account), "account does not own its entry");
        assertEq(registry.getAgentWallet(account.I_AGENT_ID()), address(account), "account is not the agentWallet");
        assertEq(bonds.bondOf(address(account)), BOND, "bond not held");
        assertEq(account.messageOf(0, address(usdc), 0, data), message, "JS message differs from messageOf");

        // ACT: the relayer verifies the signature in steps, then executes
        vm.startPrank(relayer);
        SlhDsaStepVerifier.Status status = _verifyInSteps(message, vm.parseJsonBytes(json, ".sig"));
        account.execute(address(usdc), 0, data, 0);
        vm.stopPrank();

        // ASSERT: the payment arrived, once
        assertEq(uint8(status), uint8(SlhDsaStepVerifier.Status.Verified), "real signature not verified");
        assertEq(usdc.balanceOf(bob), PAYMENT, "bob was not paid");
        assertEq(usdc.balanceOf(address(account)), 10e6 - PAYMENT, "account paid the wrong amount");
        assertEq(bonds.bondOf(address(account)), BOND, "paying touched the bond");

        vm.expectRevert(abi.encodeWithSelector(AgentAccount.AgentAccount__WrongNonce.selector, 1, 0));
        vm.prank(relayer);
        account.execute(address(usdc), 0, data, 0);
    }

    function testAnotherOperatorCannotUseAlicesSignature() public {
        // ARRANGE: mallory makes an account with alice's public key (anyone can copy a public key)
        address mallory = makeAddr("mallory");
        usdc.mint(mallory, BOND);
        vm.prank(mallory);
        usdc.approve(address(bonds), BOND);
        vm.prank(mallory);
        AgentAccount copy = factory.create(pk, URI, BOND, Policies.unlimited(), Policies.noGuardian());
        usdc.mint(address(copy), 10e6);

        bytes memory data = vm.parseJsonBytes(json, ".data");
        _verifyInSteps(vm.parseJsonBytes32(json, ".message"), vm.parseJsonBytes(json, ".sig"));

        // ACT / ASSERT: alice's signature names alice's account, so it moves nothing from the copy
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentAccount.AgentAccount__NotSigned.selector, copy.messageOf(0, address(usdc), 0, data)
            )
        );
        copy.execute(address(usdc), 0, data, 0);
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _verifyInSteps(bytes32 message, bytes memory sig) internal returns (SlhDsaStepVerifier.Status status) {
        uint256[] memory layers = vm.parseJsonUintArray(json, ".layers");
        bytes memory ctx = bytes("queue/agent-account/execute/v1");
        uint256 cut = HEAD + layers[0] * LAYER;
        bytes32 jobId;
        (jobId, status) = verifier.start(pk, abi.encodePacked(message), ctx, _slice(sig, 0, cut), uint8(layers[0]));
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

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _skipUnderCoverage() internal {
        vm.skip(vm.isContext(VmSafe.ForgeContext.Coverage));
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPermissionedResolver} from "@ensdomains/contracts-v2/resolver/interfaces/IPermissionedResolver.sol";
import {NameCoder} from "@ens/contracts/utils/NameCoder.sol";

import {EnsSepolia} from "test/utils/EnsSepolia.sol";

/// @dev The whole naming story on a Sepolia fork, read back the way a buyer agent would: through the Universal
///      Resolver, from the name alone. The Namer names alice and her service; each party writes only its keys;
///      the service is pruned and goes silent.
contract OperatorNamingTest is EnsSepolia {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant HEDERA_TESTNET = 2147483944;
    string internal constant OPERATOR = "alice.queue.eth";
    string internal constant SERVICE = "llama-70b.alice.queue.eth";
    /// @dev ENSIP-25 key for agent #271 in Hedera testnet's ERC-8004 registry (ERC-7930 address).
    string internal constant ENSIP25_8004 =
        "agent-registration[0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e][271]";

    address internal wallet = makeAddr("queue-alice-wallet");
    address internal recordKey = makeAddr("queue-alice-record-key");
    /// @dev Alice's AgentAccount on Hedera (checkpoint 6).
    address internal hederaAccount = 0x8426E7A67F2a3fc42cB3aC522CF1bd5ae9eB4757;

    /*//////////////////////////////////////////////////////////////
                                 SETUP
    //////////////////////////////////////////////////////////////*/

    function setUp() public {
        _forkAndDeploy();
    }

    /*//////////////////////////////////////////////////////////////
                                 TESTS
    //////////////////////////////////////////////////////////////*/

    function testFindPayAndPruneFromTheNameAlone() public {
        // ARRANGE: the Namer names alice (with her ENSIP-25 link) and lists her service
        bytes[] memory records = new bytes[](1);
        records[0] = _setText(ENSIP25_8004, "1", OPERATOR);
        vm.startPrank(namer);
        (, IPermissionedResolver resolver) = registrar.registerOperator("alice", wallet, recordKey, records);
        records[0] = _setText("agent-context", "Llama 3.3 70B, temperature 0", SERVICE);
        registrar.registerService("alice", "llama-70b", records);
        vm.stopPrank();

        // ACT: alice's wallet sets where she is paid; her agent prices itself; the Namer scores it
        vm.startPrank(wallet);
        resolver.setAddress(_dns(SERVICE), HEDERA_TESTNET, abi.encodePacked(hederaAccount));
        resolver.setData(_dns(OPERATOR), "payment-preference", hex"0001000002012800");
        vm.stopPrank();
        vm.prank(recordKey);
        resolver.setText(_dns(SERVICE), "queue.price", "0.002 USDC / 1k tokens");
        vm.prank(namer);
        resolver.setText(_dns(SERVICE), "queue.reputation", "100");

        // ASSERT: a buyer finds all of it from the name
        assertEq(_resolveText(OPERATOR, ENSIP25_8004), "1", "ENSIP-25 link");
        assertEq(_resolveText(SERVICE, "agent-context"), "Llama 3.3 70B, temperature 0", "context");
        assertEq(_resolveText(SERVICE, "queue.price"), "0.002 USDC / 1k tokens", "price");
        assertEq(_resolveText(SERVICE, "queue.reputation"), "100", "reputation");
        assertEq(_resolveAddr(SERVICE, HEDERA_TESTNET), abi.encodePacked(hederaAccount), "Hedera payee");

        // ACT: the service is caught and pruned
        vm.prank(namer);
        registrar.pruneService("alice", "llama-70b");

        // ASSERT: nothing left to pay
        assertEq(_resolveAddr(SERVICE, HEDERA_TESTNET), "", "pruned service still has a payee");
        assertEq(_resolveText(SERVICE, "queue.price"), "", "pruned service still has a price");
        assertEq(_resolveText(OPERATOR, ENSIP25_8004), "1", "operator lost its link");
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _resolveAddr(string memory name, uint256 coinType) internal view returns (bytes memory) {
        bytes memory call =
            abi.encodeWithSignature("addr(bytes32,uint256)", NameCoder.namehash(NameCoder.encode(name), 0), coinType);
        (bytes memory result,) = UNIVERSAL_RESOLVER.resolve(NameCoder.encode(name), call);
        return abi.decode(result, (bytes));
    }
}

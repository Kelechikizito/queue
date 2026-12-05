// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @dev Stands in for `SlhDsaStepVerifier`: the test decides which messages count as signed.
contract MockStepVerifier {
    mapping(bytes32 key => bool verified) private s_verified;

    function markVerified(bytes calldata pk, bytes calldata ctx, bytes calldata message) external {
        s_verified[keccak256(abi.encode(pk, ctx, message))] = true;
    }

    function isVerified(bytes calldata pk, bytes calldata ctx, bytes calldata message) external view returns (bool) {
        return s_verified[keccak256(abi.encode(pk, ctx, message))];
    }
}

/// @dev Etched at `0x167` in place of Hedera's token service. Answers with whatever code sits in slot 0
///      (set it with `vm.store`) and remembers the last association.
contract MockHts {
    int64 public s_code;
    address public s_account;
    address public s_token;

    function associateToken(address account, address token) external returns (int64) {
        s_account = account;
        s_token = token;
        return s_code;
    }
}

/// @dev A call target that records what it got.
contract Recorder {
    uint256 public s_calls;
    uint256 public s_lastValue;
    bytes public s_lastData;

    function hit(uint256 x) external payable returns (uint256) {
        ++s_calls;
        s_lastValue = msg.value;
        s_lastData = msg.data;
        return x * 2;
    }

    function fail() external pure {
        revert("nope");
    }
}

/// @dev From inside a signed call, tries to run another signed call on the same account.
contract Reenterer {
    function again(address account, address target, uint256 value, bytes calldata data, uint256 nonce) external {
        (bool ok,) =
            account.call(abi.encodeWithSignature("execute(address,uint256,bytes,uint256)", target, value, data, nonce));
        require(ok, "re-entry blocked");
    }
}

/// @dev A token whose `transfer` tries to run another signed call on the account that called it.
contract ReentrantToken {
    bytes public s_next;

    function arm(bytes calldata call) external {
        s_next = call;
    }

    function transfer(address, uint256) external returns (bool) {
        (bool ok,) = msg.sender.call(s_next);
        require(ok, "re-entry blocked");
        return true;
    }
}

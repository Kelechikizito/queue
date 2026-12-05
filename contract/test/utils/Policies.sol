// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AgentAccount} from "src/AgentAccount.sol";

/// @dev Spending policies for tests.
library Policies {
    /// @dev No caps: for tests about other rules. Unknown calls and HBAR are still held.
    function unlimited() internal pure returns (AgentAccount.Policy memory) {
        return AgentAccount.Policy({
            maxChannel: type(uint64).max, dailyLimit: type(uint64).max, maxApproval: type(uint64).max
        });
    }

    /// @dev No passkey: held calls can only expire or be cancelled.
    function noGuardian() internal pure returns (AgentAccount.Guardian memory) {
        return AgentAccount.Guardian({x: bytes32(0), y: bytes32(0)});
    }
}

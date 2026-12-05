// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";

import {AgentAccount} from "src/AgentAccount.sol";

/// @dev Real passkey signatures for tests: a P-256 key signs a WebAuthn assertion shaped like a browser's
///      (`navigator.credentials.get`), with user presence and user verification set.
library Passkeys {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551;

    /// @dev Where `"challenge"` and `"type"` start in the client data JSON below.
    uint256 private constant CHALLENGE_INDEX = 23;
    uint256 private constant TYPE_INDEX = 1;

    function guardianOf(uint256 key) internal pure returns (AgentAccount.Guardian memory) {
        (uint256 x, uint256 y) = VM.publicKeyP256(key);
        return AgentAccount.Guardian({x: bytes32(x), y: bytes32(y)});
    }

    /// @dev The assertion a browser returns when `key`'s passkey signs `challenge`.
    function sign(uint256 key, bytes32 challenge) internal pure returns (WebAuthn.WebAuthnAuth memory auth) {
        // rpIdHash, flags (UP | UV), sign counter
        bytes memory authenticatorData = abi.encodePacked(sha256("queue.example"), bytes1(0x05), uint32(1));
        string memory clientDataJSON = string.concat(
            '{"type":"webauthn.get","challenge":"',
            Base64.encodeURL(abi.encodePacked(challenge)),
            '","origin":"https://queue.example","crossOrigin":false}'
        );
        bytes32 digest = sha256(abi.encodePacked(authenticatorData, sha256(bytes(clientDataJSON))));
        (bytes32 r, bytes32 s) = VM.signP256(key, digest);
        // P256 accepts only the low-s form, as browsers' libraries also produce
        if (uint256(s) > N / 2) s = bytes32(N - uint256(s));
        auth = WebAuthn.WebAuthnAuth({
            r: r,
            s: s,
            challengeIndex: CHALLENGE_INDEX,
            typeIndex: TYPE_INDEX,
            authenticatorData: authenticatorData,
            clientDataJSON: clientDataJSON
        });
    }
}

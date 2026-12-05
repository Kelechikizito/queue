// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title IIdentityRegistry
/// @notice The parts of the ERC-8004 v2.0.0 IdentityRegistry Queue uses. Live on Hedera testnet at
///         `0x8004A818BFB912233c491871b3d84c89A494BD9e`.
/// @dev `register` mints the agent NFT to the caller and makes the caller its `agentWallet`. Moving the NFT
///      clears `agentWallet`, which is why each `AgentAccount` registers itself.
interface IIdentityRegistry {
    function register(string memory agentURI) external returns (uint256 agentId);
    function setAgentURI(uint256 agentId, string calldata newURI) external;
    function ownerOf(uint256 agentId) external view returns (address);
    function getAgentWallet(uint256 agentId) external view returns (address);
    function tokenURI(uint256 agentId) external view returns (string memory);
}

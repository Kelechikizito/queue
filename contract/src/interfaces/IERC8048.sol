// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title IERC8048Metadata
/// @notice ERC-8048 on-chain metadata for token registries. ERC-165 id `0xdf670be1`.
interface IERC8048Metadata {
    /// @notice Emitted when a token's metadata value for a key changes.
    event MetadataSet(uint256 indexed tokenId, string indexed indexedKey, string key, bytes value);

    function metadata(uint256 tokenId, string calldata key) external view returns (bytes memory);
}

/// @title IERC8048TokenMetadataAuthority
/// @notice ERC-8048's metadata authority extension: one account writes every token's metadata. ERC-165 id `0x04f90b41`.
interface IERC8048TokenMetadataAuthority {
    /// @notice Emitted whenever the collection's metadata authority is set, changed or cleared.
    event TokenMetadataAuthoritySet(address indexed authority);

    function tokenMetadataAuthority() external view returns (address);
}

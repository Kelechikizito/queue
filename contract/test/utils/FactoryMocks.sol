// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @dev Six decimals, like USDC.
contract MockUsdc is ERC20 {
    constructor() ERC20("Mock USDC", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @dev The ERC-8004 IdentityRegistry's `register(string)` as deployed: ids from 0, `_safeMint` to the caller,
///      caller becomes `agentWallet`, a transfer clears it.
contract MockIdentityRegistry is ERC721 {
    uint256 private s_lastId;
    mapping(uint256 agentId => string uri) private s_uris;
    mapping(uint256 agentId => address wallet) private s_wallets;

    constructor() ERC721("AgentIdentity", "AGENT") {}

    function register(string memory agentURI) external returns (uint256 agentId) {
        agentId = s_lastId++;
        s_wallets[agentId] = msg.sender;
        _safeMint(msg.sender, agentId);
        s_uris[agentId] = agentURI;
    }

    function setAgentURI(uint256 agentId, string calldata newURI) external {
        require(msg.sender == ownerOf(agentId), "not the owner");
        s_uris[agentId] = newURI;
    }

    function getAgentWallet(uint256 agentId) external view returns (address) {
        return s_wallets[agentId];
    }

    function tokenURI(uint256 agentId) public view override returns (string memory) {
        return s_uris[agentId];
    }

    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        if (_ownerOf(tokenId) != address(0) && to != address(0)) delete s_wallets[tokenId];
        return super._update(to, tokenId, auth);
    }
}

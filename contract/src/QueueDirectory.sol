// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {NameCoder} from "@ens/contracts/utils/NameCoder.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

import {IERC8048Metadata, IERC8048TokenMetadataAuthority} from "src/interfaces/IERC8048.sol";

/**
 * @title QueueDirectory
 * @author Kelechi Kizito Ugwu
 * @notice Hedera's list of live Queue services, as an ERC-721T agent registry (ERC-8048's agent profile). Each
 *         live service is a token held by its operator's `AgentAccount`, carrying its context, x402 endpoint,
 *         ENS name and Hedera address on-chain.
 * @dev Hedera contracts can't read Sepolia, so the Namer mirrors ENS here: it lists a service when its name is
 *      made and delists (burns) it when the name is pruned. `ChannelEscrow` only opens channels to listed services.
 * @dev The service's id is the namehash of its ENS name, computed here from the name, so the token's
 *      `endpoint[ens]` always matches the node buyers pay against.
 * @dev Tokens can't be transferred: the holder is the payee, and `address[<hedera>]` is kept equal to it.
 * @dev The Namer is the ERC-8048 metadata authority: the only writer. The owner can replace it.
 */
contract QueueDirectory is ERC721, Ownable2Step, IERC8048Metadata, IERC8048TokenMetadataAuthority {
    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error QueueDirectory__ZeroAddress();
    error QueueDirectory__NotNamer();
    error QueueDirectory__EmptyName();
    error QueueDirectory__AlreadyListed(bytes32 serviceNode, uint256 tokenId);
    error QueueDirectory__NotListed(bytes32 serviceNode);
    /// @dev `address[<hedera>]` always equals the token's holder; nobody sets it directly.
    error QueueDirectory__ReservedKey(string key);
    error QueueDirectory__NotTransferable();

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev ERC-721T keys this directory writes on listing.
    string public constant KEY_CONTEXT = "context";
    string public constant KEY_X402 = "endpoint[x402]";
    string public constant KEY_ENS = "endpoint[ens]";

    /// @dev `address[<ERC-7930 chain id of Hedera testnet>]`: the service's account on Hedera.
    string public constant KEY_HEDERA = "address[0x0001000002012800]";

    bytes4 private constant ERC8048_ID = 0xdf670be1;
    bytes4 private constant ERC8048_AUTHORITY_ID = 0x04f90b41;

    /// @dev The ERC-8048 metadata authority: lists, updates and delists.
    address private s_namer;

    /// @dev Token ids start at 1, so 0 means "not listed".
    uint256 private s_nextId = 1;

    mapping(bytes32 serviceNode => uint256 tokenId) private s_tokenOf;
    mapping(uint256 tokenId => bytes32 serviceNode) private s_nodeOf;
    mapping(uint256 tokenId => mapping(string key => bytes value)) private s_metadata;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event Listed(bytes32 indexed serviceNode, uint256 indexed tokenId, address indexed account, string ensName);
    event Delisted(bytes32 indexed serviceNode, uint256 indexed tokenId);

    /*//////////////////////////////////////////////////////////////
                               MODIFIERS
    //////////////////////////////////////////////////////////////*/

    modifier onlyNamer() {
        _onlyNamer();
        _;
    }

    /*//////////////////////////////////////////////////////////////
                              CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/

    /// @param owner Can replace the Namer. Two-step handover.
    /// @param namer The Namer's address: the metadata authority.
    constructor(address owner, address namer) ERC721("Queue Services", "QSVC") Ownable(owner) {
        if (namer == address(0)) revert QueueDirectory__ZeroAddress();
        s_namer = namer;
        emit TokenMetadataAuthoritySet(namer);
    }

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Lists `ensName` as a live service paid to `account`, and mints its token to `account`.
    /// @param ensName The normalized ENS name, e.g. `llama-70b.alice.queue.eth`. Its namehash is the service id.
    /// @return tokenId The service's token, which is its ERC-8004-style agent id in this registry (ENSIP-25).
    function list(string calldata ensName, address account, string calldata context, string calldata x402Endpoint)
        external
        onlyNamer
        returns (uint256 tokenId)
    {
        if (account == address(0)) revert QueueDirectory__ZeroAddress();
        if (bytes(ensName).length == 0) revert QueueDirectory__EmptyName();
        bytes32 serviceNode = NameCoder.namehash(NameCoder.encode(ensName), 0);
        uint256 existing = s_tokenOf[serviceNode];
        if (existing != 0) revert QueueDirectory__AlreadyListed(serviceNode, existing);

        tokenId = s_nextId++;
        s_tokenOf[serviceNode] = tokenId;
        s_nodeOf[tokenId] = serviceNode;
        _mint(account, tokenId);
        emit Listed(serviceNode, tokenId, account, ensName);

        _setMetadata(tokenId, KEY_HEDERA, abi.encodePacked(account));
        _setMetadata(tokenId, KEY_ENS, bytes(ensName));
        _setMetadata(tokenId, KEY_CONTEXT, bytes(context));
        _setMetadata(tokenId, KEY_X402, bytes(x402Endpoint));
    }

    /// @notice Updates one metadata record of a listed service (ERC-8048 `setMetadata`).
    function setMetadata(uint256 tokenId, string calldata key, bytes calldata value) external onlyNamer {
        _requireOwned(tokenId);
        if (keccak256(bytes(key)) == keccak256(bytes(KEY_HEDERA))) revert QueueDirectory__ReservedKey(key);
        _setMetadata(tokenId, key, value);
    }

    /// @notice Takes a service off the directory by burning its token. Its records stay readable as history.
    function delist(bytes32 serviceNode) external onlyNamer {
        uint256 tokenId = s_tokenOf[serviceNode];
        if (tokenId == 0) revert QueueDirectory__NotListed(serviceNode);

        delete s_tokenOf[serviceNode];
        emit Delisted(serviceNode, tokenId);
        _burn(tokenId);
    }

    /// @notice Replaces the Namer, e.g. after its key is rotated.
    function setNamer(address namer) external onlyOwner {
        if (namer == address(0)) revert QueueDirectory__ZeroAddress();
        s_namer = namer;
        emit TokenMetadataAuthoritySet(namer);
    }

    function metadata(uint256 tokenId, string calldata key) external view returns (bytes memory) {
        return s_metadata[tokenId][key];
    }

    function tokenMetadataAuthority() external view returns (address) {
        return s_namer;
    }

    function isListed(bytes32 serviceNode) external view returns (bool) {
        return s_tokenOf[serviceNode] != 0;
    }

    /// @notice The listed service's token and payee, or zeros if not listed.
    function serviceOf(bytes32 serviceNode) external view returns (uint256 tokenId, address account) {
        tokenId = s_tokenOf[serviceNode];
        if (tokenId != 0) account = _ownerOf(tokenId);
    }

    /// @notice The service a token was minted for. Kept after delisting.
    function nodeOf(uint256 tokenId) external view returns (bytes32) {
        return s_nodeOf[tokenId];
    }

    /*//////////////////////////////////////////////////////////////
                            PUBLIC FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == ERC8048_ID || interfaceId == ERC8048_AUTHORITY_ID || super.supportsInterface(interfaceId);
    }

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    function _setMetadata(uint256 tokenId, string memory key, bytes memory value) internal {
        s_metadata[tokenId][key] = value;
        emit MetadataSet(tokenId, key, key, value);
    }

    /// @dev Mint and burn only: the holder is the payee and must not change.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = _ownerOf(tokenId);
        if (from != address(0) && to != address(0)) revert QueueDirectory__NotTransferable();
        return super._update(to, tokenId, auth);
    }

    function _onlyNamer() internal view {
        if (msg.sender != s_namer) revert QueueDirectory__NotNamer();
    }
}

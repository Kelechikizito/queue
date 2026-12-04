// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {
    Grant,
    IEACGrantInitializable
} from "@ensdomains/contracts-v2/access-control/interfaces/IEACGrantInitializable.sol";
import {IPermissionedRegistry} from "@ensdomains/contracts-v2/registry/interfaces/IPermissionedRegistry.sol";
import {IRegistry} from "@ensdomains/contracts-v2/registry/interfaces/IRegistry.sol";
import {RegistryRolesLib} from "@ensdomains/contracts-v2/registry/libraries/RegistryRolesLib.sol";
import {IPermissionedResolver} from "@ensdomains/contracts-v2/resolver/interfaces/IPermissionedResolver.sol";
import {
    IPermissionedResolverInitializable
} from "@ensdomains/contracts-v2/resolver/interfaces/IPermissionedResolverInitializable.sol";
import {PermissionedResolverLib} from "@ensdomains/contracts-v2/resolver/libraries/PermissionedResolverLib.sol";
import {IVerifiableFactory} from "@ensdomains/verifiable-factory/IVerifiableFactory.sol";
import {NameCoder} from "@ens/contracts/utils/NameCoder.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

///      .eth registry                 ENS's, owned by ENS
///        └─ queue                   owned by Queue's owner; subregistry → I_QUEUE_REGISTRY
///             └─ I_QUEUE_REGISTRY   made here; this contract alone may register in it
///                  └─ alice         an operator: own registry + own resolver, made here
///                       └─ registry   llama-70b, qwen-coder … (services)

/**
 * @title QueueRegistrar
 * @author Kelechi Kizito Ugwu
 * @notice Hands out `<operator>.queue.eth` and `<service>.<operator>.queue.eth` on Sepolia ENSv2, and decides
 *         who may write which record, key by key, with Enhanced Access Control.
 * @dev Each operator gets its own `UserRegistry` (for its services) and its own `PermissionedResolver`, both
 *      through VerifiableFactory. In ENSv2 a per-key role covers every name in a resolver, so a shared resolver
 *      would let alice's key write bob's `queue.price`. One resolver per operator keeps them apart.
 * @dev On each operator's resolver this contract alone holds root roles. Nobody else does, not even the
 *      operator: a root `ROLE_SET_TEXT` would cover `queue.reputation`, the one record the operator must not
 *      write. Instead every party gets exactly its keys:
 *        - operator wallet: profile, addresses, payment and key records (`_operatorTexts` …)
 *        - agent record key: `queue.price`, `agent-context`, `agent-endpoint[x402]`
 *        - Namer: `queue.reputation`
 * @dev Names are owned by the operator's wallet with no roles on the token, so the operator can't point its
 *      name at another resolver or registry and slip out of these rules.
 * @dev The Namer (an off-chain service mirroring Hedera) is the only caller of the registration functions.
 *      The owner can replace it.
 */
contract QueueRegistrar is Ownable2Step, ReentrancyGuard {
    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error QueueRegistrar__ZeroAddress();
    error QueueRegistrar__NotNamer();
    error QueueRegistrar__OperatorExists(string label);
    error QueueRegistrar__UnknownOperator(string label);
    /// @dev Initial records may only be record setters, so the Namer can't grant roles or relink through them.
    error QueueRegistrar__NotARecordSetter(bytes4 selector);
    /// @dev `queue.eth` has lapsed or isn't registered, so a subname registered now would never resolve.
    error QueueRegistrar__ParentExpired();

    /*//////////////////////////////////////////////////////////////
                           TYPE DECLARATIONS
    //////////////////////////////////////////////////////////////*/

    struct Operator {
        IPermissionedRegistry registry;
        IPermissionedResolver resolver;
    }

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    /// @dev SLIP-44 / ENSIP-11 coin types the operator may set: ETH, and Hedera testnet (0x80000000 | 296).
    uint256 private constant COIN_TYPE_ETH = 60;
    uint256 private constant COIN_TYPE_HEDERA_TESTNET = 2147483944;

    /// @dev Every record role this contract keeps for itself on an operator's resolver: setters, their admins,
    ///      and linking (to wipe a pruned service's records).
    uint256 private constant RESOLVER_ROOT_ROLES = PermissionedResolverLib.ROLE_SET_ADDRESS
        | PermissionedResolverLib.ROLE_SET_ADDRESS_ADMIN | PermissionedResolverLib.ROLE_SET_TEXT
        | PermissionedResolverLib.ROLE_SET_TEXT_ADMIN | PermissionedResolverLib.ROLE_SET_DATA
        | PermissionedResolverLib.ROLE_SET_DATA_ADMIN | PermissionedResolverLib.ROLE_SET_CONTENTHASH
        | PermissionedResolverLib.ROLE_LINK;

    /// @dev What this contract needs on each registry it makes: register, prune and renew names.
    uint256 private constant REGISTRY_ROOT_ROLES =
        RegistryRolesLib.ROLE_REGISTRAR | RegistryRolesLib.ROLE_UNREGISTER | RegistryRolesLib.ROLE_RENEW;

    /// @dev The `.eth` registry, which holds `queue`.
    IPermissionedRegistry public immutable I_ETH_REGISTRY;
    IVerifiableFactory public immutable I_FACTORY;
    address public immutable I_REGISTRY_IMPL;
    address public immutable I_RESOLVER_IMPL;

    /// @dev `queue.eth`'s own registry: one entry per operator.
    IPermissionedRegistry public immutable I_QUEUE_REGISTRY;

    /// @dev `labelhash("queue")`, `queue.eth`'s id in the `.eth` registry.
    uint256 private constant QUEUE_LABEL_ID = uint256(keccak256("queue"));

    address private s_namer;

    mapping(bytes32 labelHash => Operator operator) private s_operators;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event OperatorRegistered(
        string label, address indexed owner, address indexed recordKey, address registry, address resolver
    );
    event ServiceRegistered(string operatorLabel, string serviceLabel, address indexed owner);
    event ServicePruned(string operatorLabel, string serviceLabel);
    event NamerSet(address indexed namer);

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

    /// @notice Makes `queue.eth`'s registry. The owner then points `queue.eth`'s subregistry at it.
    /// @param owner Can replace the Namer. Two-step handover.
    constructor(
        address owner,
        address namer,
        IPermissionedRegistry ethRegistry,
        IVerifiableFactory factory,
        address registryImpl,
        address resolverImpl
    ) Ownable(owner) {
        if (
            namer == address(0) || address(ethRegistry) == address(0) || address(factory) == address(0)
                || registryImpl == address(0) || resolverImpl == address(0)
        ) revert QueueRegistrar__ZeroAddress();

        s_namer = namer;
        I_ETH_REGISTRY = ethRegistry;
        I_FACTORY = factory;
        I_REGISTRY_IMPL = registryImpl;
        I_RESOLVER_IMPL = resolverImpl;
        emit NamerSet(namer);

        I_QUEUE_REGISTRY = _newRegistry(uint256(keccak256("queue.eth")));
    }

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Registers `<label>.queue.eth` to `owner`, with its own registry and resolver, and grants each
    ///         party its record keys.
    /// @param owner The operator's Sepolia wallet. Owns the name; gets its profile, address and payment keys.
    /// @param recordKey The agent runtime's key. Gets only `queue.price`, `agent-context`, `agent-endpoint[x402]`.
    /// @param records Setter calls (`setText`, `setData`, `setAddress`) for the first records, e.g. ENSIP-25.
    function registerOperator(string calldata label, address owner, address recordKey, bytes[] calldata records)
        external
        onlyNamer
        nonReentrant
        returns (IPermissionedRegistry registry, IPermissionedResolver resolver)
    {
        if (owner == address(0) || recordKey == address(0)) revert QueueRegistrar__ZeroAddress();
        bytes32 labelHash = keccak256(bytes(label));
        if (address(s_operators[labelHash].registry) != address(0)) revert QueueRegistrar__OperatorExists(label);
        uint64 expiry = _parentExpiry();

        // Checked above: a second deploy at the same CREATE2 address would burn all the gas sent.
        registry = _newRegistry(uint256(keccak256(abi.encode("registry", labelHash))));
        resolver = _newResolver(uint256(keccak256(abi.encode("resolver", labelHash))));
        s_operators[labelHash] = Operator(registry, resolver);
        emit OperatorRegistered(label, owner, recordKey, address(registry), address(resolver));

        I_QUEUE_REGISTRY.register(label, owner, IRegistry(address(registry)), address(resolver), 0, expiry);

        bytes memory name = _operatorName(label);
        _grantOperator(resolver, name, owner);
        _grantRecordKey(resolver, name, recordKey);
        _grantText(resolver, name, "queue.reputation", s_namer);
        _writeRecords(resolver, records);
    }

    /// @notice Registers `<service>.<operator>.queue.eth` to the operator's wallet, on the operator's resolver,
    ///         and writes its first records.
    function registerService(string calldata operatorLabel, string calldata serviceLabel, bytes[] calldata records)
        external
        onlyNamer
        nonReentrant
    {
        Operator memory op = _operator(operatorLabel);
        address owner = I_QUEUE_REGISTRY.getOwner(uint256(keccak256(bytes(operatorLabel))));
        emit ServiceRegistered(operatorLabel, serviceLabel, owner);

        op.registry.register(serviceLabel, owner, IRegistry(address(0)), address(op.resolver), 0, _parentExpiry());
        _writeRecords(op.resolver, records);
    }

    /// @notice Removes a service's name, e.g. after it was caught lying (checkpoint 17), and wipes its records.
    /// @dev Unregistering alone is not enough: ENS then falls back to the parent's resolver, which is the same
    ///      resolver and still holds the service's records. Linking the name to record 0 (the empty default)
    ///      leaves it nothing to answer with. Registering it again starts a fresh record.
    function pruneService(string calldata operatorLabel, string calldata serviceLabel) external onlyNamer nonReentrant {
        Operator memory op = _operator(operatorLabel);
        emit ServicePruned(operatorLabel, serviceLabel);
        op.registry.unregister(uint256(keccak256(bytes(serviceLabel))));
        op.resolver.linkToRecord(NameCoder.encode(string.concat(serviceLabel, ".", operatorLabel, ".queue.eth")), 0);
    }

    /// @notice Replaces the Namer, e.g. after its key is rotated. The old Namer keeps `queue.reputation` on
    ///         existing operators' resolvers until revoked there.
    function setNamer(address namer) external onlyOwner {
        if (namer == address(0)) revert QueueRegistrar__ZeroAddress();
        s_namer = namer;
        emit NamerSet(namer);
    }

    function getNamer() external view returns (address) {
        return s_namer;
    }

    /// @notice The operator's registry and resolver, or zeros if `label` isn't an operator.
    function operatorOf(string calldata label) external view returns (Operator memory) {
        return s_operators[keccak256(bytes(label))];
    }

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    function _newRegistry(uint256 salt) internal returns (IPermissionedRegistry) {
        Grant[] memory grants = new Grant[](1);
        grants[0] = Grant(address(this), REGISTRY_ROOT_ROLES);
        bytes memory init = abi.encodeCall(IEACGrantInitializable.initialize, (grants));
        return IPermissionedRegistry(I_FACTORY.deployProxy(I_REGISTRY_IMPL, salt, init));
    }

    function _newResolver(uint256 salt) internal returns (IPermissionedResolver) {
        Grant[] memory grants = new Grant[](1);
        grants[0] = Grant(address(this), RESOLVER_ROOT_ROLES);
        bytes memory init = abi.encodeCall(IPermissionedResolverInitializable.initialize, (grants, new bytes[](0)));
        return IPermissionedResolver(I_FACTORY.deployProxy(I_RESOLVER_IMPL, salt, init));
    }

    /// @dev The operator's keys: profile (ENSIP-18/12), discovery (ENSIP-26) except the record key's, Queue's
    ///      own keys, both addresses, and the ENSIP-28/31 data records.
    function _grantOperator(IPermissionedResolver resolver, bytes memory name, address owner) internal {
        string[13] memory texts = [
            "alias",
            "description",
            "avatar",
            "url",
            "agent-endpoint[mcp]",
            "agent-endpoint[a2a]",
            "agent-endpoint[web]",
            "queue.pq-scheme",
            "queue.pq-pubkey",
            "queue.guardian",
            "queue.model",
            "queue.hcs-topic",
            "queue.price"
        ];
        for (uint256 i; i < texts.length; ++i) {
            _grantText(resolver, name, texts[i], owner);
        }
        _grantText(resolver, name, "agent-context", owner);
        _grantText(resolver, name, "agent-endpoint[x402]", owner);
        resolver.grantSetterRoles(
            abi.encodeWithSignature("setAddress(bytes,uint256,bytes)", name, COIN_TYPE_ETH, ""), owner
        );
        resolver.grantSetterRoles(
            abi.encodeWithSignature("setAddress(bytes,uint256,bytes)", name, COIN_TYPE_HEDERA_TESTNET, ""), owner
        );
        resolver.grantSetterRoles(
            abi.encodeWithSignature("setData(bytes,string,bytes)", name, "payment-preference", ""), owner
        );
        resolver.grantSetterRoles(
            abi.encodeWithSignature("setData(bytes,string,bytes)", name, "accounts[296]", ""), owner
        );
    }

    /// @dev The agent's own key re-prices and re-describes the agent, nothing else.
    function _grantRecordKey(IPermissionedResolver resolver, bytes memory name, address recordKey) internal {
        _grantText(resolver, name, "queue.price", recordKey);
        _grantText(resolver, name, "agent-context", recordKey);
        _grantText(resolver, name, "agent-endpoint[x402]", recordKey);
    }

    /// @dev The role is per key across the whole resolver; `name` only fills the setter's first argument.
    function _grantText(IPermissionedResolver resolver, bytes memory name, string memory key, address account)
        internal
    {
        resolver.grantSetterRoles(abi.encodeWithSignature("setText(bytes,string,string)", name, key, ""), account);
    }

    function _writeRecords(IPermissionedResolver resolver, bytes[] calldata records) internal {
        for (uint256 i; i < records.length; ++i) {
            bytes4 selector = bytes4(records[i]);
            if (
                selector != bytes4(keccak256("setText(bytes,string,string)"))
                    && selector != bytes4(keccak256("setData(bytes,string,bytes)"))
                    && selector != bytes4(keccak256("setAddress(bytes,uint256,bytes)"))
            ) revert QueueRegistrar__NotARecordSetter(selector);
        }
        if (records.length != 0) resolver.multicall(records);
    }

    function _operator(string calldata label) internal view returns (Operator memory op) {
        op = s_operators[keccak256(bytes(label))];
        if (address(op.registry) == address(0)) revert QueueRegistrar__UnknownOperator(label);
    }

    /// @dev Subnames never outlive `queue.eth`, so none is left pointing nowhere when it lapses.
    function _parentExpiry() internal view returns (uint64 expiry) {
        expiry = I_ETH_REGISTRY.getExpiry(QUEUE_LABEL_ID);
        if (expiry <= block.timestamp) revert QueueRegistrar__ParentExpired();
    }

    function _operatorName(string calldata label) internal pure returns (bytes memory) {
        return NameCoder.encode(string.concat(label, ".queue.eth"));
    }

    function _onlyNamer() internal view {
        if (msg.sender != s_namer) revert QueueRegistrar__NotNamer();
    }
}

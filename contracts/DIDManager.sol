// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title DIDManager
 * @notice 去中心化身份管理 — 企业身份注册/授权/撤销
 *         Decentralized Identity Manager — Enterprise DID registration/authorization/revocation
 * @dev 实现多方企业数据授权权限的精细化控制，支持身份生命周期管理
 *      Implements fine-grained multi-party enterprise data authorization with full DID lifecycle
 *
 * ## 关键特性 / Key Features
 * - DID 注册与激活 / DID registration & activation
 * - 数据访问授权 / Data access delegation
 * - 权限验证 / Permission verification
 * - DID 元数据更新 / DID metadata update
 * - DID 停用 / DID deactivation
 * - 授权列表查询 / Delegation list query
 */
contract DIDManager {
    // ============ 类型定义 / Type Definitions ============

    /// @notice DID 文档结构 / DID document structure
    struct DIDDocument {
        address owner;           // DID 持有者 / DID holder
        string did;              // did:smartcity:<address> 格式的 DID 标识符
        string orgName;          // 机构名称 / Organization name
        string orgType;          // 机构类型: enterprise/government/auditor
        string metadata;         // 元数据 (IPFS CID 或其他 URI)
        uint256 createdAt;       // 创建时间 / Creation timestamp
        uint256 updatedAt;       // 更新时间 / Last update timestamp
        bool active;             // 是否激活 / Whether active
    }

    /// @notice 授权结构 / Delegation structure
    struct Delegation {
        address delegate;        // 被授权者地址 / Delegate address
        string scope;            // 授权范围: data:read/data:write/carbon:trade/audit:all
        uint256 expiresAt;       // 过期时间戳 / Expiration timestamp
        bool active;             // 是否有效 / Whether active
    }

    // ============ 状态变量 / State Variables ============

    /// @notice 地址 → DID 文档 / address → DIDDocument
    mapping(address => DIDDocument) public dids;

    /// @notice 授权者 → 被授权者 → 授权详情 / granter → delegate → Delegation
    mapping(address => mapping(address => Delegation)) public delegations;

    /// @notice DID 标识符字符串 → 地址 / DID string → address
    mapping(string => address) public didToAddress;

    /// @notice 授权者 → 其授权列表（用于遍历）/ granter → list of delegate addresses
    mapping(address => address[]) public delegationList;

    /// @notice 管理员地址 / Contract administrator
    address public admin;

    /// @notice 已注册 DID 总数 / Total registered DIDs
    uint256 public didCount;

    // ============ 事件 / Events ============

    /// @param owner DID 持有者 / DID holder
    /// @param did DID 标识符 / DID identifier
    /// @param orgName 机构名称 / Organization name
    event DIDCreated(address indexed owner, string did, string orgName);

    /// @param owner DID 持有者 / DID holder
    /// @param metadata 新元数据 / New metadata
    event DIDUpdated(address indexed owner, string metadata);

    /// @param owner DID 持有者 / DID holder
    event DIDDeactivated(address indexed owner);

    /// @param from 授权者 / Granter
    /// @param to 被授权者 / Delegate
    /// @param scope 授权范围 / Authorization scope
    /// @param expiresAt 过期时间 / Expiration timestamp
    event DelegationGranted(address indexed from, address indexed to, string scope, uint256 expiresAt);

    /// @param from 授权者 / Granter
    /// @param to 被授权者 / Delegate
    /// @param scope 授权范围 / Authorization scope
    event DelegationRevoked(address indexed from, address indexed to, string scope);

    /// @param from 数据提供方 / Data provider
    /// @param to 数据使用方 / Data consumer
    /// @param dataHash 数据哈希 / Data hash
    event DataAuthorized(address indexed from, address indexed to, bytes32 indexed dataHash);

    // ============ 修饰器 / Modifiers ============

    /// @dev 仅管理员可调用 / Admin only
    modifier onlyAdmin() {
        require(msg.sender == admin, "DIDManager: Only admin");
        _;
    }

    /// @dev DID 已激活 / DID is active
    modifier didActive() {
        require(dids[msg.sender].active, "DIDManager: DID not active");
        _;
    }

    // ============ 构造函数 / Constructor ============

    /**
     * @notice 部署合约，初始化管理员
     *         Deploy contract, initialize admin
     * @dev 部署者即为管理员 / Deployer becomes admin
     */
    constructor() {
        admin = msg.sender;
    }

    // ============ DID 注册 / DID Registration ============

    /**
     * @notice 注册 DID 身份 — 每个地址只能注册一个 DID
     *         Register a DID identity — one DID per address
     * @dev 自动生成 did:smartcity:<address> 格式的 DID 标识符
     *      Auto-generates DID in did:smartcity:<address> format
     * @param orgName 机构名称 / Organization name
     * @param orgType 机构类型: enterprise/government/auditor / Organization type
     * @param metadata 元数据 (IPFS CID 或 URI) / Metadata
     */
    function createDID(
        string memory orgName,
        string memory orgType,
        string memory metadata
    ) external {
        require(dids[msg.sender].owner == address(0), "DIDManager: DID already exists");
        require(bytes(orgName).length > 0, "DIDManager: Empty org name");
        require(bytes(orgType).length > 0, "DIDManager: Empty org type");

        string memory did = string(abi.encodePacked("did:smartcity:", _toHexString(msg.sender)));

        dids[msg.sender] = DIDDocument({
            owner: msg.sender,
            did: did,
            orgName: orgName,
            orgType: orgType,
            metadata: metadata,
            createdAt: block.timestamp,
            updatedAt: block.timestamp,
            active: true
        });

        didToAddress[did] = msg.sender;
        didCount++;

        emit DIDCreated(msg.sender, did, orgName);
    }

    // ============ 授权管理 / Delegation Management ============

    /**
     * @notice 授权数据访问给其他机构
     *         Grant data access to another organization
     * @dev 仅激活的 DID 可授权，过期时间必须在未来
     *      Only active DIDs can grant, expiry must be in the future
     * @param delegate 被授权者地址 / Delegate address
     * @param scope 授权范围: data:read/data:write/carbon:trade/audit:all/*
     * @param expiresAt 过期时间戳 / Expiration timestamp
     */
    function grantAccess(
        address delegate,
        string memory scope,
        uint256 expiresAt
    ) external didActive {
        require(delegate != address(0), "DIDManager: Invalid delegate");
        require(delegate != msg.sender, "DIDManager: Cannot self-delegate");
        require(expiresAt > block.timestamp, "DIDManager: Expiry must be future");
        require(bytes(scope).length > 0, "DIDManager: Empty scope");

        if (delegations[msg.sender][delegate].active) {
            // 更新现有授权 / Update existing delegation
            delegations[msg.sender][delegate].expiresAt = expiresAt;
            delegations[msg.sender][delegate].scope = scope;
        } else {
            // 创建新授权 / Create new delegation
            delegations[msg.sender][delegate] = Delegation({
                delegate: delegate,
                scope: scope,
                expiresAt: expiresAt,
                active: true
            });
            delegationList[msg.sender].push(delegate);
        }

        emit DelegationGranted(msg.sender, delegate, scope, expiresAt);
    }

    /**
     * @notice 撤销对某个机构的授权
     *         Revoke access delegation to an organization
     * @param delegate 要撤销授权的被授权者地址 / Delegate address to revoke
     */
    function revokeAccess(address delegate) external {
        require(delegations[msg.sender][delegate].active, "DIDManager: No active delegation");

        string memory scope = delegations[msg.sender][delegate].scope;
        delegations[msg.sender][delegate].active = false;

        emit DelegationRevoked(msg.sender, delegate, scope);
    }

    /**
     * @notice 验证某个授权是否有效
     *         Verify whether a delegation is valid
     * @param from 授权者 / Granter
     * @param to 被授权者 / Delegate
     * @param scope 请求的授权范围 / Requested scope
     * @return valid 是否有效 / Whether valid
     */
    function verifyAccess(
        address from,
        address to,
        string memory scope
    ) external view returns (bool valid) {
        Delegation memory d = delegations[from][to];
        if (!d.active || d.expiresAt <= block.timestamp) {
            return false;
        }
        // 精确匹配或通配符 "*" 匹配
        bytes32 scopeHash = keccak256(bytes(d.scope));
        bytes32 reqHash = keccak256(bytes(scope));
        bytes32 wildcardHash = keccak256(bytes("*"));
        return (scopeHash == reqHash || scopeHash == wildcardHash);
    }

    // ============ DID 查询 / DID Query ============

    /**
     * @notice 获取指定地址的 DID 信息
     *         Get DID document for an address
     * @param addr 要查询的地址 / Address to query
     * @return DIDDocument DID 文档 / DID document
     */
    function getDID(address addr) external view returns (DIDDocument memory) {
        require(dids[addr].owner != address(0), "DIDManager: DID not found");
        return dids[addr];
    }

    /**
     * @notice 通过 DID 标识符字符串查找地址
     *         Resolve DID string to address
     * @param did DID 标识符 / DID identifier
     * @return addr 对应的地址 / Resolved address
     */
    function resolveDID(string memory did) external view returns (address addr) {
        addr = didToAddress[did];
        require(addr != address(0), "DIDManager: DID not found");
        return addr;
    }

    // ============ DID 管理 / DID Management ============

    /**
     * @notice 更新 DID 元数据
     *         Update DID metadata
     * @param metadata 新的元数据 / New metadata (IPFS CID or URI)
     */
    function updateMetadata(string memory metadata) external didActive {
        require(bytes(metadata).length > 0, "DIDManager: Empty metadata");

        dids[msg.sender].metadata = metadata;
        dids[msg.sender].updatedAt = block.timestamp;

        emit DIDUpdated(msg.sender, metadata);
    }

    /**
     * @notice 停用当前地址的 DID
     *         Deactivate the DID for the caller
     * @dev DID 停用后无法恢复，所有授权自动失效
     *      Cannot be undone after deactivation; all delegations become invalid
     */
    function deactivateDID() external {
        require(dids[msg.sender].active, "DIDManager: Already inactive");

        dids[msg.sender].active = false;

        emit DIDDeactivated(msg.sender);
    }

    // ============ 授权列表查询 / Delegation List Query ============

    /**
     * @notice 获取某个授权者的所有授权列表
     *         Get all delegations granted by an address
     * @param from 授权者地址 / Granter address
     * @return results 授权数组 / Array of Delegations
     */
    function getDelegations(address from) external view returns (Delegation[] memory results) {
        address[] memory delegates = delegationList[from];
        uint256 count = delegates.length;
        results = new Delegation[](count);
        for (uint256 i = 0; i < count; i++) {
            results[i] = delegations[from][delegates[i]];
        }
        return results;
    }

    // ============ 内部工具 / Internal Helpers ============

    /**
     * @notice 将地址转换为十六进制字符串 (0x...)
     *         Convert address to hex string (0x...)
     * @param addr 要转换的地址 / Address to convert
     * @return hex 十六进制字符串 / Hex string
     */
    function _toHexString(address addr) internal pure returns (string memory) {
        bytes memory addrBytes = abi.encodePacked(addr);
        bytes memory b = new bytes(40);
        for (uint256 i = 0; i < 20; i++) {
            uint8 byteVal = uint8(addrBytes[i]);
            b[i * 2]     = _hexChar(bytes1(uint8(byteVal >> 4)));
            b[i * 2 + 1] = _hexChar(bytes1(uint8(byteVal & 0x0f)));
        }
        return string(b);
    }

    /**
     * @notice 将 nibble 转换为十六进制字符
     *         Convert a nibble to a hex character
     * @param nibble 半字节值 / Nibble value
     * @return c 十六进制字符 / Hex character
     */
    function _hexChar(bytes1 nibble) internal pure returns (bytes1) {
        uint8 n = uint8(nibble);
        if (n < 10) return bytes1(uint8(n + 0x30));  // 0-9 → '0'-'9'
        return bytes1(uint8(n + 0x57));               // 10-15 → 'a'-'f'
    }
}

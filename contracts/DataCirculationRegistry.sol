// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title DataCirculationRegistry
 * @notice 数据流通注册合约 — 链上数据指纹存证、版本管理与访问控制
 *         Data Circulation Registry — On-chain data fingerprint, version management & access control
 * @dev 敏感数据存 IPFS，哈希锚定链上，实现"链下存储、链上验证"
 *      Sensitive data stored off-chain (IPFS), hash anchored on-chain for "off-chain storage, on-chain verification"
 *
 * ## 关键特性 / Key Features
 * - 数据注册 / Data registration
 * - 数据完整性验证 / Data integrity verification
 * - 数据版本更新（新 IPFS CID）/ Data version update (new IPFS CID)
 * - 数据撤销 / Data revocation
 * - 按注册者查询 / Query by registrant
 * - 细粒度访问控制 / Granular access control
 * - 紧急暂停机制 / Emergency pause mechanism
 * - 重入防护 / Reentrancy guard
 */
contract DataCirculationRegistry {
    // ============ 类型定义 / Type Definitions ============

    /// @notice 数据记录结构体 / Data record structure
    struct DataRecord {
        address registrar;       // 注册者 / Registrant
        string ipfsCid;          // IPFS 内容标识符（链下原文） / IPFS content identifier
        bytes32 dataHash;        // 数据哈希 / Data hash (SHA-256)
        string dataType;         // 数据类型: traffic/environment/energy/water
        string description;      // 描述 / Description
        uint256 registeredAt;    // 注册时间戳 / Registration timestamp
        uint256 updatedAt;       // 最后更新时间 / Last update timestamp
        bool exists;             // 是否存在（撤销后为 false）/ Whether the record exists
    }

    // ============ 状态变量 / State Variables ============

    /// @notice 数据哈希 → 数据记录映射 / dataHash → DataRecord mapping
    mapping(bytes32 => DataRecord) public registry;
    /// @notice 数据哈希 → 用户 → 是否有访问权限 / dataHash → user → hasAccess
    mapping(bytes32 => mapping(address => bool)) public accessGrants;
    /// @notice 注册者地址 → 其注册的数据哈希列表 / registrant → list of their data hashes
    mapping(address => bytes32[]) private _registrarData;

    /// @notice 合约 owner 地址 / Contract owner address
    address public owner;
    /// @notice 当前有效数据记录总数 / Total count of active records
    uint256 public recordCount;

    // --- 暂停机制 / Pause Mechanism ---
    bool public paused;

    // --- 重入防护 / Reentrancy Guard ---
    uint256 private _status;
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    // ============ 事件 / Events ============

    /// @param dataHash 数据哈希 / Data hash
    /// @param registrar 注册者 / Registrant
    /// @param ipfsCid IPFS 标识符 / IPFS CID
    /// @param dataType 数据类型 / Data type
    event DataRegistered(
        bytes32 indexed dataHash,
        address indexed registrar,
        string ipfsCid,
        string dataType
    );
    /// @param dataHash 数据哈希 / Data hash
    /// @param to 被授权者 / Grantee
    event AccessGranted(bytes32 indexed dataHash, address indexed to);
    /// @param dataHash 数据哈希 / Data hash
    /// @param from 被撤销者 / Revokee
    event AccessRevoked(bytes32 indexed dataHash, address indexed from);
    /// @param dataHash 数据哈希 / Data hash
    /// @param valid 是否有效 / Whether valid
    event DataVerified(bytes32 indexed dataHash, bool valid);
    /// @param dataHash 数据哈希 / Data hash
    event DataRevoked(bytes32 indexed dataHash);
    /// @param dataHash 数据哈希 / Data hash
    /// @param oldCid 旧 IPFS CID / Old IPFS CID
    /// @param newCid 新 IPFS CID / New IPFS CID
    event DataUpdated(bytes32 indexed dataHash, string oldCid, string newCid);
    /// @param dataHash 数据哈希 / Data hash
    /// @param isMatch 是否匹配 / Whether hash matches
    event DataIntegrityVerified(bytes32 indexed dataHash, bool isMatch);
    /// @param account 触发暂停的账户 / Account that paused
    event Paused(address indexed account);
    /// @param account 触发恢复的账户 / Account that unpaused
    event Unpaused(address indexed account);

    // ============ 修饰器 / Modifiers ============

    /// @dev 限制只有 owner 可调用 / Restrict to owner only
    modifier onlyOwner() {
        require(msg.sender == owner, "DataRegistry: Only owner");
        _;
    }

    /// @dev 合约未暂停时可用 / When contract is not paused
    modifier whenNotPaused() {
        require(!paused, "DataRegistry: Paused");
        _;
    }

    /// @dev 合约暂停时可用 / When contract is paused
    modifier whenPaused() {
        require(paused, "DataRegistry: Not paused");
        _;
    }

    /// @dev 重入防护锁 / Reentrancy guard
    modifier nonReentrant() {
        require(_status != _ENTERED, "DataRegistry: ReentrancyGuard: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    // ============ 构造函数 / Constructor ============

    /**
     * @notice 部署合约，初始化 owner
     *         Deploy contract, initialize owner
     * @dev 部署者即 owner / Deployer is owner
     */
    constructor() {
        owner = msg.sender;
        _status = _NOT_ENTERED;
    }

    // ============ 暂停控制 / Pause Control ============

    /**
     * @notice 暂停合约（紧急停止所有功能）
     *         Pause the contract (emergency stop all functions)
     * @dev 仅 owner 可在未暂停时调用 / Only owner when not paused
     */
    function pause() external onlyOwner whenNotPaused {
        paused = true;
        emit Paused(msg.sender);
    }

    /**
     * @notice 恢复合约（重新启用所有功能）
     *         Unpause the contract (resume all functions)
     * @dev 仅 owner 可在暂停时调用 / Only owner when paused
     */
    function unpause() external onlyOwner whenPaused {
        paused = false;
        emit Unpaused(msg.sender);
    }

    // ============ 数据注册 / Data Registration ============

    /**
     * @notice 注册数据指纹 — 原文存 IPFS，哈希锚定链上
     *         Register data fingerprint — store original on IPFS, anchor hash on-chain
     * @dev dataHash 不能重复，所有参数必须有效
     *      dataHash must be unique, all params must be valid
     * @param ipfsCid IPFS 内容标识符 / IPFS content identifier
     * @param dataHash 数据哈希（SHA-256）/ Data hash (SHA-256)
     * @param dataType 数据类型（traffic/environment/energy/water）/ Data type
     * @param description 数据描述 / Data description
     */
    function registerData(
        string memory ipfsCid,
        bytes32 dataHash,
        string memory dataType,
        string memory description
    ) external whenNotPaused nonReentrant {
        require(dataHash != bytes32(0), "DataRegistry: Zero hash");
        require(!registry[dataHash].exists, "DataRegistry: Data already registered");
        require(bytes(ipfsCid).length > 0, "DataRegistry: Empty IPFS CID");
        require(bytes(dataType).length > 0, "DataRegistry: Empty data type");
        require(bytes(description).length > 0, "DataRegistry: Empty description");

        registry[dataHash] = DataRecord({
            registrar: msg.sender,
            ipfsCid: ipfsCid,
            dataHash: dataHash,
            dataType: dataType,
            description: description,
            registeredAt: block.timestamp,
            updatedAt: block.timestamp,
            exists: true
        });

        // 注册者默认有访问权 / Registrant automatically gets access
        accessGrants[dataHash][msg.sender] = true;
        _registrarData[msg.sender].push(dataHash);
        recordCount++;

        emit DataRegistered(dataHash, msg.sender, ipfsCid, dataType);
    }

    // ============ 数据验证 / Data Verification ============

    /**
     * @notice 验证数据是否存在并返回元数据
     *         Verify data existence and return metadata
     * @param dataHash 待验证的数据哈希 / Data hash to verify
     * @return valid 是否存在 / Whether record exists
     * @return ipfsCid IPFS 内容标识符 / IPFS CID
     * @return registrar 注册者地址 / Registrant address
     * @return dataType 数据类型 / Data type
     */
    function verifyData(bytes32 dataHash) external view returns (
        bool valid,
        string memory ipfsCid,
        address registrar,
        string memory dataType
    ) {
        DataRecord storage record = registry[dataHash];
        return (record.exists, record.ipfsCid, record.registrar, record.dataType);
    }

    /**
     * @notice 验证数据完整性 — 传入原始数据，合约计算哈希并与链上比对
     *         Verify data integrity — pass original data, contract computes hash and compares
     * @dev 传入原始数据字节，合约用 keccak256 计算哈希后与链上存储比对
     *      Pass raw data bytes, contract computes keccak256 hash and compares with on-chain record
     * @param dataHash 链上数据哈希 / On-chain data hash
     * @param originalData 原始数据字节 / Original data bytes
     * @return isMatch 是否匹配 / Whether hash matches
     */
    function verifyDataIntegrity(bytes32 dataHash, bytes calldata originalData)
        external
        view
        returns (bool isMatch)
    {
        require(registry[dataHash].exists, "DataRegistry: Record does not exist");
        bytes32 computedHash = keccak256(originalData);
        isMatch = (computedHash == dataHash);
        return isMatch;
    }

    // ============ 数据更新 / Data Update ============

    /**
     * @notice 更新数据记录的 IPFS CID（新版本）
     *         Update data record's IPFS CID (new version)
     * @dev 仅注册者可调用，记录必须存在
     *      Only registrant can call, record must exist
     * @param dataHash 要更新的数据哈希 / Data hash to update
     * @param newIpfsCid 新的 IPFS CID / New IPFS CID
     */
    function updateData(bytes32 dataHash, string memory newIpfsCid)
        external
        whenNotPaused
        nonReentrant
    {
        require(registry[dataHash].exists, "DataRegistry: Record does not exist");
        require(registry[dataHash].registrar == msg.sender, "DataRegistry: Only registrar can update");
        require(bytes(newIpfsCid).length > 0, "DataRegistry: Empty IPFS CID");

        string memory oldCid = registry[dataHash].ipfsCid;
        registry[dataHash].ipfsCid = newIpfsCid;
        registry[dataHash].updatedAt = block.timestamp;

        emit DataUpdated(dataHash, oldCid, newIpfsCid);
    }

    // ============ 数据撤销 / Data Revocation ============

    /**
     * @notice 撤销（软删除）数据记录
     *         Revoke (soft-delete) a data record
     * @dev 仅注册者可调用，设置 exists = false 但保留历史
     *      Only registrant can call, sets exists = false but preserves history
     * @param dataHash 要撤销的数据哈希 / Data hash to revoke
     */
    function revokeData(bytes32 dataHash)
        external
        whenNotPaused
        nonReentrant
    {
        require(registry[dataHash].exists, "DataRegistry: Record does not exist");
        require(registry[dataHash].registrar == msg.sender, "DataRegistry: Only registrar can revoke");

        registry[dataHash].exists = false;
        recordCount--;

        emit DataRevoked(dataHash);
    }

    // ============ 访问控制 / Access Control ============

    /**
     * @notice 授权用户访问数据
     *         Grant data access to a user
     * @dev 仅注册者可调用 / Only registrant can call
     * @param dataHash 数据哈希 / Data hash
     * @param to 被授权者 / Grantee address
     */
    function grantAccess(bytes32 dataHash, address to)
        external
        whenNotPaused
    {
        require(registry[dataHash].exists, "DataRegistry: Record does not exist");
        require(registry[dataHash].registrar == msg.sender, "DataRegistry: Only registrar can grant");
        require(to != address(0), "DataRegistry: Zero address");

        accessGrants[dataHash][to] = true;
        emit AccessGranted(dataHash, to);
    }

    /**
     * @notice 撤销用户的数据访问权限
     *         Revoke data access from a user
     * @dev 仅注册者可调用 / Only registrant can call
     * @param dataHash 数据哈希 / Data hash
     * @param from 被撤销者 / Revokee address
     */
    function revokeAccess(bytes32 dataHash, address from)
        external
        whenNotPaused
    {
        require(registry[dataHash].exists, "DataRegistry: Record does not exist");
        require(registry[dataHash].registrar == msg.sender, "DataRegistry: Only registrar can revoke");
        require(from != address(0), "DataRegistry: Zero address");

        accessGrants[dataHash][from] = false;
        emit AccessRevoked(dataHash, from);
    }

    /**
     * @notice 检查用户是否有数据访问权限
     *         Check if a user has data access
     * @param dataHash 数据哈希 / Data hash
     * @param user 用户地址 / User address
     * @return 是否有权限 / Whether has access
     */
    function hasAccess(bytes32 dataHash, address user) external view returns (bool) {
        return accessGrants[dataHash][user];
    }

    // ============ 查询函数 / Query Functions ============

    /**
     * @notice 获取数据记录的完整详情
     *         Get full details of a data record
     * @param dataHash 数据哈希 / Data hash
     * @return 完整 DataRecord 结构体 / Full DataRecord struct
     */
    function getRecord(bytes32 dataHash) external view returns (DataRecord memory) {
        return registry[dataHash];
    }

    /**
     * @notice 查询某注册者的所有数据哈希列表
     *         Query all data hashes registered by a specific address
     * @param registrant 注册者地址 / Registrant address
     * @return 数据哈希数组 / Array of data hashes
     */
    function getDataByRegistrar(address registrant) external view returns (bytes32[] memory) {
        require(registrant != address(0), "DataRegistry: Zero address");
        return _registrarData[registrant];
    }

    /**
     * @notice 获取某注册者的数据记录总数
     *         Get total number of records for a registrant
     * @param registrant 注册者地址 / Registrant address
     * @return 记录数量 / Record count
     */
    function getRegistrarDataCount(address registrant) external view returns (uint256) {
        return _registrarData[registrant].length;
    }
}

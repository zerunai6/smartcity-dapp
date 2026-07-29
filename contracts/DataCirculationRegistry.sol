// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title DataCirculationRegistry
 * @notice 数据流通注册合约 — 链上数据指纹存证与访问控制
 * @dev 敏感数据存IPFS，哈希锚定链上，实现"链下存储、链上验证"
 */
contract DataCirculationRegistry {
    struct DataRecord {
        address registrar;       // 注册者
        string ipfsCid;          // IPFS内容标识符(链下原文)
        bytes32 dataHash;        // SHA-256数据哈希
        string dataType;         // 数据类型: traffic/environment/energy/water
        string description;      // 描述
        uint256 registeredAt;    // 注册时间戳
        bool exists;
    }

    mapping(bytes32 => DataRecord) public registry;
    mapping(bytes32 => mapping(address => bool)) public accessGrants;
    
    address public owner;
    uint256 public recordCount;

    event DataRegistered(
        bytes32 indexed dataHash,
        address indexed registrar,
        string ipfsCid,
        string dataType
    );
    event AccessGranted(bytes32 indexed dataHash, address indexed to);
    event AccessRevoked(bytes32 indexed dataHash, address indexed from);
    event DataVerified(bytes32 indexed dataHash, bool valid);
    event DataRevoked(bytes32 indexed dataHash);

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    /**
     * @notice 注册数据指纹 — 原文存IPFS，哈希锚定链上
     * @param ipfsCid IPFS内容标识符
     * @param dataHash SHA-256数据哈希
     * @param dataType 数据类型
     * @param description 数据描述
     */
    function registerData(
        string memory ipfsCid,
        bytes32 dataHash,
        string memory dataType,
        string memory description
    ) external {
        require(!registry[dataHash].exists, "Data already registered");
        
        registry[dataHash] = DataRecord({
            registrar: msg.sender,
            ipfsCid: ipfsCid,
            dataHash: dataHash,
            dataType: dataType,
            description: description,
            registeredAt: block.timestamp,
            exists: true
        });
        
        accessGrants[dataHash][msg.sender] = true; // 注册者默认有访问权
        recordCount++;
        
        emit DataRegistered(dataHash, msg.sender, ipfsCid, dataType);
    }

    /**
     * @notice 验证数据完整性 — 对比传入哈希与链上存储哈希
     * @param dataHash 待验证的数据哈希
     * @return valid 是否匹配
     * @return ipfsCid IPFS内容标识符
     * @return registrar 注册者地址
     * @return dataType 数据类型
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
     * @notice 授权数据访问
     */
    function grantAccess(bytes32 dataHash, address to) external {
        require(registry[dataHash].registrar == msg.sender, "Only registrar can grant");
        accessGrants[dataHash][to] = true;
        emit AccessGranted(dataHash, to);
    }

    /**
     * @notice 撤销数据访问权限
     */
    function revokeAccess(bytes32 dataHash, address from) external {
        require(registry[dataHash].registrar == msg.sender, "Only registrar can revoke");
        accessGrants[dataHash][from] = false;
        emit AccessRevoked(dataHash, from);
    }

    /**
     * @notice 作废数据记录
     */
    function revokeData(bytes32 dataHash) external {
        require(registry[dataHash].registrar == msg.sender, "Only registrar can revoke");
        registry[dataHash].exists = false;
        emit DataRevoked(dataHash);
    }

    /**
     * @notice 检查是否有访问权限
     */
    function hasAccess(bytes32 dataHash, address user) external view returns (bool) {
        return accessGrants[dataHash][user];
    }

    /**
     * @notice 获取数据记录详情
     */
    function getRecord(bytes32 dataHash) external view returns (DataRecord memory) {
        return registry[dataHash];
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title AuditLog
 * @notice 链上审计日志模块 — 不可篡改的操作记录存证
 *         On-chain Audit Log Module — Tamper-proof operation recording
 * @dev 所有关键业务操作都通过此合约记录，形成完整的审计追踪链
 *      All critical business operations are recorded here for a complete audit trail
 *
 * ## 关键特性 / Key Features
 * - 通用操作日志记录 / Generic operation logging
 * - 按参与者地址查询 / Query by participant address
 * - 按操作类型查询 / Query by operation type
 * - 日志范围查询 / Time-range log query
 * - 日志计数统计 / Log count statistics
 * - 事件驱动审计追踪 / Event-driven audit trail
 */
contract AuditLog {
    // ============ 类型定义 / Type Definitions ============

    /// @notice 审计日志条目结构 / Audit log entry structure
    struct LogEntry {
        uint256 id;                 // 日志 ID / Log ID
        address actor;              // 操作者 / Actor address
        string action;              // 操作类型: DID_CREATE/REPORT_SUBMIT/REPORT_APPROVE/CC_ISSUE/CC_TRANSFER/CC_RETIRE/DATA_REGISTER/ACCESS_GRANT/ACCESS_REVOKE
        string target;              // 操作目标描述 / Target description (e.g. org name, data hash, contract name)
        string details;             // 操作详情 / Operation details (JSON string or key-value pairs)
        bytes32 dataHash;           // 关联数据哈希 / Associated data hash (optional, bytes32(0) if none)
        uint256 timestamp;          // 操作时间戳 / Operation timestamp
    }

    // ============ 状态变量 / State Variables ============

    /// @notice 日志 ID → 日志条目 / logId → LogEntry
    mapping(uint256 => LogEntry) public logs;

    /// @notice 操作者地址 → 其日志 ID 列表 / actor → list of log IDs
    mapping(address => uint256[]) private _actorLogs;

    /// @notice 操作类型 → 日志 ID 列表 / action type → list of log IDs
    mapping(string => uint256[]) private _actionLogs;

    /// @notice 自增日志计数器 / Auto-increment log counter
    uint256 public logCounter;

    /// @notice 合约管理员地址 / Contract admin address
    address public admin;

    // ============ 事件 / Events ============

    /**
     * @notice 新日志记录事件 / New log entry event
     * @param logId 日志 ID / Log ID
     * @param actor 操作者 / Actor
     * @param action 操作类型 / Action type
     * @param timestamp 时间戳 / Timestamp
     */
    event LogRecorded(
        uint256 indexed logId,
        address indexed actor,
        string indexed action,
        uint256 timestamp
    );

    /**
     * @notice 批量日志记录事件 / Batch log entry event
     * @param count 记录数量 / Number of entries
     * @param firstId 首个日志 ID / First log ID
     */
    event BatchLogRecorded(uint256 count, uint256 firstId);

    // ============ 修饰器 / Modifiers ============

    /// @dev 仅管理员可调用 / Admin only
    modifier onlyAdmin() {
        require(msg.sender == admin, "AuditLog: Only admin");
        _;
    }

    // ============ 构造函数 / Constructor ============

    /**
     * @notice 部署合约，初始化管理员
     *         Deploy contract, initialize admin
     */
    constructor() {
        admin = msg.sender;
    }

    // ============ 日志记录 / Log Recording ============

    /**
     * @notice 记录单条操作日志
     *         Record a single operation log entry
     * @dev 任何人都可以调用（操作者由 actor 参数指定）
     *      Anyone can call; the actor is explicitly passed as a parameter
     * @param actor 操作者地址 / Actor address
     * @param action 操作类型 / Action type
     * @param target 操作目标描述 / Target description
     * @param details 操作详情 / Operation details
     * @param dataHash 关联数据哈希 / Associated data hash
     * @return logId 日志 ID / Log ID
     */
    function recordLog(
        address actor,
        string memory action,
        string memory target,
        string memory details,
        bytes32 dataHash
    ) external returns (uint256 logId) {
        require(actor != address(0), "AuditLog: Zero actor address");
        require(bytes(action).length > 0, "AuditLog: Empty action");
        require(bytes(target).length > 0, "AuditLog: Empty target");

        logCounter++;
        logId = logCounter;

        logs[logId] = LogEntry({
            id: logId,
            actor: actor,
            action: action,
            target: target,
            details: details,
            dataHash: dataHash,
            timestamp: block.timestamp
        });

        _actorLogs[actor].push(logId);
        _actionLogs[action].push(logId);

        emit LogRecorded(logId, actor, action, block.timestamp);
        return logId;
    }

    /**
     * @notice 批量记录操作日志（三合一）
     *         Record multiple operation logs in one call (batch of 3)
     * @dev gas 优化：一次调用记录多条日志 / Gas optimization: record multiple logs in one tx
     * @param actors 操作者地址数组 / Array of actor addresses
     * @param actions 操作类型数组 / Array of action types
     * @param targets 操作目标数组 / Array of targets
     * @param details 操作详情数组 / Array of details
     * @param dataHashes 数据哈希数组 / Array of data hashes
     * @return firstId 首个日志 ID / First log ID
     */
    function batchRecord(
        address[] calldata actors,
        string[] calldata actions,
        string[] calldata targets,
        string[] calldata details,
        bytes32[] calldata dataHashes
    ) external returns (uint256 firstId) {
        uint256 len = actors.length;
        require(len > 0, "AuditLog: Empty batch");
        require(
            len == actions.length &&
            len == targets.length &&
            len == details.length &&
            len == dataHashes.length,
            "AuditLog: Array length mismatch"
        );
        require(len <= 10, "AuditLog: Batch too large (max 10)");

        firstId = logCounter + 1;

        for (uint256 i = 0; i < len; i++) {
            require(actors[i] != address(0), "AuditLog: Zero actor address");
            require(bytes(actions[i]).length > 0, "AuditLog: Empty action");
            require(bytes(targets[i]).length > 0, "AuditLog: Empty target");

            logCounter++;
            uint256 logId = logCounter;

            logs[logId] = LogEntry({
                id: logId,
                actor: actors[i],
                action: actions[i],
                target: targets[i],
                details: details[i],
                dataHash: dataHashes[i],
                timestamp: block.timestamp
            });

            _actorLogs[actors[i]].push(logId);
            _actionLogs[actions[i]].push(logId);

            emit LogRecorded(logId, actors[i], actions[i], block.timestamp);
        }

        emit BatchLogRecorded(len, firstId);
        return firstId;
    }

    // ============ 日志查询 / Log Query ============

    /**
     * @notice 获取指定操作者的所有日志
     *         Get all logs for a specific actor
     * @param actor 操作者地址 / Actor address
     * @return results 日志条目数组 / Array of log entries
     */
    function getLogsByActor(address actor) external view returns (LogEntry[] memory results) {
        uint256[] memory ids = _actorLogs[actor];
        uint256 count = ids.length;
        results = new LogEntry[](count);
        for (uint256 i = 0; i < count; i++) {
            results[i] = logs[ids[i]];
        }
        return results;
    }

    /**
     * @notice 获取指定操作类型的所有日志
     *         Get all logs for a specific action type
     * @param action 操作类型 / Action type
     * @return results 日志条目数组 / Array of log entries
     */
    function getLogsByAction(string memory action) external view returns (LogEntry[] memory results) {
        uint256[] memory ids = _actionLogs[action];
        uint256 count = ids.length;
        results = new LogEntry[](count);
        for (uint256 i = 0; i < count; i++) {
            results[i] = logs[ids[i]];
        }
        return results;
    }

    /**
     * @notice 获取指定 ID 范围的日志
     *         Get logs by ID range
     * @param fromId 起始 ID (inclusive)
     * @param toId 结束 ID (inclusive)
     * @return results 日志条目数组 / Array of log entries
     */
    function getLogsByRange(uint256 fromId, uint256 toId) external view returns (LogEntry[] memory results) {
        require(fromId > 0 && toId <= logCounter && fromId <= toId, "AuditLog: Invalid range");
        uint256 count = toId - fromId + 1;
        // 限制单次查询数量避免 gas 耗尽
        require(count <= 100, "AuditLog: Range too large (max 100)");

        results = new LogEntry[](count);
        uint256 index = 0;
        for (uint256 i = fromId; i <= toId; i++) {
            results[index] = logs[i];
            index++;
        }
        return results;
    }

    /**
     * @notice 获取某个操作者的日志数量
     *         Get log count for a specific actor
     * @param actor 操作者地址 / Actor address
     * @return count 日志数量 / Number of logs
     */
    function getActorLogCount(address actor) external view returns (uint256 count) {
        return _actorLogs[actor].length;
    }

    /**
     * @notice 获取总日志数量
     *         Get total number of logs
     * @return count 日志总量 / Total log count
     */
    function getTotalLogCount() external view returns (uint256 count) {
        return logCounter;
    }

    // ============ 管理 / Administration ============

    /**
     * @notice 转移管理员权限
     *         Transfer admin role
     * @param newAdmin 新管理员地址 / New admin address
     */
    function transferAdmin(address newAdmin) external onlyAdmin {
        require(newAdmin != address(0), "AuditLog: Zero address");
        admin = newAdmin;
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title AuditCompliance
 * @notice 审计合规合约 — 排放报告提交/审核/存证/批量操作
 *         Audit Compliance Contract — Emission report submission/review/notarization/batch operations
 * @dev 确保第三方审计过程公开可验证，支持批量审批和按状态筛选
 *      Ensures third-party audit process is publicly verifiable, supports batch approval and status filtering
 *
 * ## 关键特性 / Key Features
 * - 报告提交与审批 / Report submission & approval
 * - 带原因的拒绝 / Rejection with reason
 * - 批量审批 / Batch approval
 * - 按状态筛选报告 / Filter reports by status
 * - 审计师授权管理 / Auditor authorization management
 * - 紧急暂停机制 / Emergency pause mechanism
 * - 重入防护 / Reentrancy guard
 */
contract AuditCompliance {
    // ============ 类型定义 / Type Definitions ============

    /// @notice 报告状态枚举 / Report status enum
    enum ReportStatus { Pending, Approved, Rejected }

    /// @notice 审计报告结构体 / Audit report structure
    struct AuditReport {
        uint256 id;                // 报告 ID / Report ID
        address submitter;         // 提交者 / Submitter
        string orgName;            // 被审计机构 / Audited organization
        string period;             // 审计期间（如 2026Q3）/ Audit period
        bytes32 dataHash;          // 关联的碳排数据哈希 / Associated emission data hash
        string ipfsCid;            // 完整审计报告 IPFS 地址 / Full audit report IPFS address
        ReportStatus status;       // 报告状态 / Report status
        uint256 submittedAt;       // 提交时间戳 / Submission timestamp
        uint256 resolvedAt;        // 处理时间戳 / Resolution timestamp
        string rejectReason;       // 拒绝原因 / Rejection reason
        address auditor;           // 审核人 / Auditor
    }

    // ============ 状态变量 / State Variables ============

    /// @notice 报告 ID → 报告详情映射 / reportId → AuditReport mapping
    mapping(uint256 => AuditReport) public reports;
    /// @notice 自增报告计数器 / Auto-increment report counter
    uint256 public reportCounter;

    /// @notice 合约 owner（审计署）/ Contract owner (audit authority)
    address public owner;
    /// @notice 地址 → 是否为授权审计师 / address → is authorized auditor
    mapping(address => bool) public auditors;

    // --- 暂停机制 / Pause Mechanism ---
    bool public paused;

    // --- 重入防护 / Reentrancy Guard ---
    uint256 private _status;
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    // ============ 事件 / Events ============

    /// @param reportId 报告 ID / Report ID
    /// @param submitter 提交者 / Submitter
    /// @param orgName 被审计机构 / Audited organization
    /// @param dataHash 关联数据哈希 / Associated data hash
    event ReportSubmitted(
        uint256 indexed reportId,
        address indexed submitter,
        string orgName,
        bytes32 dataHash
    );
    /// @param reportId 报告 ID / Report ID
    /// @param auditor 审核人 / Auditor
    event ReportApproved(uint256 indexed reportId, address indexed auditor);
    /// @param reportId 报告 ID / Report ID
    /// @param reason 拒绝原因 / Rejection reason
    event ReportRejected(uint256 indexed reportId, string reason);
    /// @param auditor 被授权审计师 / Authorized auditor
    event AuditorAuthorized(address indexed auditor);
    /// @param auditor 被撤销审计师 / Revoked auditor
    event AuditorRevoked(address indexed auditor);
    /// @param account 触发暂停的账户 / Account that paused
    event Paused(address indexed account);
    /// @param account 触发恢复的账户 / Account that unpaused
    event Unpaused(address indexed account);

    // ============ 修饰器 / Modifiers ============

    /// @dev 仅 owner 可调用 / Owner only
    modifier onlyOwner() {
        require(msg.sender == owner, "AuditCompliance: Only owner");
        _;
    }

    /// @dev 仅授权审计师或 owner 可调用 / Only authorized auditor or owner
    modifier onlyAuditor() {
        require(auditors[msg.sender] || msg.sender == owner, "AuditCompliance: Not authorized auditor");
        _;
    }

    /// @dev 合约未暂停时可用 / When contract is not paused
    modifier whenNotPaused() {
        require(!paused, "AuditCompliance: Paused");
        _;
    }

    /// @dev 合约暂停时可用 / When contract is paused
    modifier whenPaused() {
        require(paused, "AuditCompliance: Not paused");
        _;
    }

    /// @dev 重入防护锁 / Reentrancy guard
    modifier nonReentrant() {
        require(_status != _ENTERED, "AuditCompliance: ReentrancyGuard: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    // ============ 构造函数 / Constructor ============

    /**
     * @notice 部署合约，设置初始 owner 并自动授权为审计师
     *         Deploy contract, set initial owner and auto-authorize as auditor
     * @dev 部署者即 owner 和第一位审计师
     *      Deployer is owner and first auditor
     */
    constructor() {
        owner = msg.sender;
        auditors[msg.sender] = true;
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

    // ============ 审计师管理 / Auditor Management ============

    /**
     * @notice 授权地址为审计师
     *         Authorize an address as an auditor
     * @dev 仅 owner 或现有审计师可调用
     *      Only owner or existing auditor can call
     * @param auditor 要授权的地址 / Address to authorize
     */
    function authorizeAuditor(address auditor) external onlyAuditor whenNotPaused {
        require(auditor != address(0), "AuditCompliance: Zero address");
        require(!auditors[auditor], "AuditCompliance: Already authorized");

        auditors[auditor] = true;
        emit AuditorAuthorized(auditor);
    }

    /**
     * @notice 撤销审计师权限
     *         Revoke auditor authorization
     * @dev 仅 owner 可调用，不可撤销自己的权限
     *      Only owner can call, cannot revoke own authorization
     * @param auditor 要撤销的审计师地址 / Auditor address to revoke
     */
    function revokeAuditor(address auditor) external onlyOwner {
        require(auditor != address(0), "AuditCompliance: Zero address");
        require(auditor != owner, "AuditCompliance: Cannot revoke owner");
        require(auditors[auditor], "AuditCompliance: Not an auditor");

        auditors[auditor] = false;
        emit AuditorRevoked(auditor);
    }

    // ============ 报告提交 / Report Submission ============

    /**
     * @notice 提交审计报告
     *         Submit an audit report
     * @dev 任何人均可提交，报告初始状态为 Pending
     *      Anyone can submit, initial status is Pending
     * @param orgName 被审计机构名称 / Audited organization name
     * @param period 审计期间（如 2026Q3）/ Audit period
     * @param dataHash 关联数据哈希 / Associated data hash
     * @param ipfsCid 完整报告 IPFS 地址 / Full report IPFS address
     * @return 报告 ID / Report ID
     */
    function submitReport(
        string memory orgName,
        string memory period,
        bytes32 dataHash,
        string memory ipfsCid
    ) external whenNotPaused nonReentrant returns (uint256) {
        require(bytes(orgName).length > 0, "AuditCompliance: Empty orgName");
        require(bytes(period).length > 0, "AuditCompliance: Empty period");
        require(dataHash != bytes32(0), "AuditCompliance: Zero hash");
        require(bytes(ipfsCid).length > 0, "AuditCompliance: Empty IPFS CID");

        reportCounter++;
        uint256 newId = reportCounter;

        reports[newId] = AuditReport({
            id: newId,
            submitter: msg.sender,
            orgName: orgName,
            period: period,
            dataHash: dataHash,
            ipfsCid: ipfsCid,
            status: ReportStatus.Pending,
            submittedAt: block.timestamp,
            resolvedAt: 0,
            rejectReason: "",
            auditor: address(0)
        });

        emit ReportSubmitted(newId, msg.sender, orgName, dataHash);
        return newId;
    }

    // ============ 报告审批 / Report Approval ============

    /**
     * @notice 批准审计报告（单条）
     *         Approve a single audit report
     * @dev 仅审计师可调用，报告必须处于 Pending 状态
     *      Only auditor can call, report must be Pending
     * @param reportId 报告 ID / Report ID
     */
    function approveReport(uint256 reportId) external onlyAuditor whenNotPaused nonReentrant {
        require(reportId > 0 && reportId <= reportCounter, "AuditCompliance: Invalid report ID");
        require(reports[reportId].status == ReportStatus.Pending, "AuditCompliance: Already resolved");

        reports[reportId].status = ReportStatus.Approved;
        reports[reportId].resolvedAt = block.timestamp;
        reports[reportId].auditor = msg.sender;

        emit ReportApproved(reportId, msg.sender);
    }

    /**
     * @notice 批量批准审计报告
     *         Batch approve multiple audit reports
     * @dev 仅审计师可调用，所有报告必须处于 Pending 状态
     *      Only auditor can call, all reports must be Pending
     * @param reportIds 报告 ID 数组 / Array of report IDs
     */
    function batchApproveReports(uint256[] calldata reportIds)
        external
        onlyAuditor
        whenNotPaused
        nonReentrant
    {
        require(reportIds.length > 0, "AuditCompliance: Empty array");
        require(reportIds.length <= 100, "AuditCompliance: Batch too large (max 100)");

        for (uint256 i = 0; i < reportIds.length; i++) {
            uint256 rid = reportIds[i];
            require(rid > 0 && rid <= reportCounter, "AuditCompliance: Invalid report ID");
            require(reports[rid].status == ReportStatus.Pending, "AuditCompliance: Already resolved");

            reports[rid].status = ReportStatus.Approved;
            reports[rid].resolvedAt = block.timestamp;
            reports[rid].auditor = msg.sender;

            emit ReportApproved(rid, msg.sender);
        }
    }

    /**
     * @notice 拒绝审计报告（带原因）
     *         Reject an audit report with a reason
     * @dev 仅审计师可调用，报告必须处于 Pending 状态
     *      Only auditor can call, report must be Pending
     * @param reportId 报告 ID / Report ID
     * @param reason 拒绝原因 / Rejection reason
     */
    function rejectReport(uint256 reportId, string memory reason)
        external
        onlyAuditor
        whenNotPaused
        nonReentrant
    {
        require(reportId > 0 && reportId <= reportCounter, "AuditCompliance: Invalid report ID");
        require(reports[reportId].status == ReportStatus.Pending, "AuditCompliance: Already resolved");
        require(bytes(reason).length > 0, "AuditCompliance: Empty reason");

        reports[reportId].status = ReportStatus.Rejected;
        reports[reportId].resolvedAt = block.timestamp;
        reports[reportId].rejectReason = reason;
        reports[reportId].auditor = msg.sender;

        emit ReportRejected(reportId, reason);
    }

    // ============ 查询函数 / Query Functions ============

    /**
     * @notice 获取报告状态摘要
     *         Get report status summary
     * @param reportId 报告 ID / Report ID
     * @return status 报告状态 / Report status
     * @return submitter 提交者地址 / Submitter address
     * @return orgName 被审计机构 / Audited organization
     * @return submittedAt 提交时间 / Submission time
     */
    function getReportStatus(uint256 reportId) external view returns (
        ReportStatus status,
        address submitter,
        string memory orgName,
        uint256 submittedAt
    ) {
        AuditReport storage r = reports[reportId];
        return (r.status, r.submitter, r.orgName, r.submittedAt);
    }

    /**
     * @notice 获取完整报告信息
     *         Get full report details
     * @param reportId 报告 ID / Report ID
     * @return 完整 AuditReport 结构体 / Full AuditReport struct
     */
    function getReport(uint256 reportId) external view returns (AuditReport memory) {
        return reports[reportId];
    }

    /**
     * @notice 获取已提交报告的总数
     *         Get total number of submitted reports
     * @return 报告总数 / Total report count
     */
    function getReportCount() external view returns (uint256) {
        return reportCounter;
    }

    /**
     * @notice 按状态筛选报告 ID 列表
     *         Filter report IDs by status
     * @dev 返回匹配指定状态的所有报告 ID
     *      Returns all report IDs matching the given status
     * @param status 目标状态（0=Pending, 1=Approved, 2=Rejected）/ Target status
     * @return 匹配的报告 ID 数组 / Array of matching report IDs
     */
    function getReportsByStatus(ReportStatus status) external view returns (uint256[] memory) {
        uint256 count = 0;

        // 第一遍：计数 / First pass: count
        for (uint256 i = 1; i <= reportCounter; i++) {
            if (reports[i].status == status) {
                count++;
            }
        }

        // 第二遍：填充 / Second pass: populate
        uint256[] memory result = new uint256[](count);
        uint256 index = 0;
        for (uint256 i = 1; i <= reportCounter; i++) {
            if (reports[i].status == status) {
                result[index] = i;
                index++;
            }
        }

        return result;
    }
}

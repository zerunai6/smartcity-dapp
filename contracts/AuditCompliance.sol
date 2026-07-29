// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title AuditCompliance
 * @notice 审计合规合约 — 排放报告提交/审核/存证
 * @dev 确保第三方审计过程公开可验证
 */
contract AuditCompliance {
    enum ReportStatus { Pending, Approved, Rejected }

    struct AuditReport {
        uint256 id;
        address submitter;
        string orgName;          // 被审计机构
        string period;           // 审计期间: 如2026Q3
        bytes32 dataHash;        // 关联的碳排数据哈希
        string ipfsCid;          // 完整审计报告IPFS地址
        ReportStatus status;
        uint256 submittedAt;
        uint256 resolvedAt;
        string rejectReason;
        address auditor;         // 审核人
    }

    mapping(uint256 => AuditReport) public reports;
    uint256 public reportCounter;
    
    address public owner;        // 审计署
    mapping(address => bool) public auditors; // 授权审计师

    event ReportSubmitted(
        uint256 indexed reportId,
        address indexed submitter,
        string orgName,
        bytes32 dataHash
    );
    event ReportApproved(uint256 indexed reportId, address indexed auditor);
    event ReportRejected(uint256 indexed reportId, string reason);
    event AuditorAuthorized(address indexed auditor);
    event AuditorRevoked(address indexed auditor);

    modifier onlyAuditor() {
        require(auditors[msg.sender] || msg.sender == owner, "Not authorized auditor");
        _;
    }

    constructor() {
        owner = msg.sender;
        auditors[msg.sender] = true;
    }

    /**
     * @notice 授权审计师
     */
    function authorizeAuditor(address auditor) external onlyAuditor {
        auditors[auditor] = true;
        emit AuditorAuthorized(auditor);
    }

    /**
     * @notice 撤销审计师权限
     */
    function revokeAuditor(address auditor) external {
        require(msg.sender == owner, "Only owner");
        auditors[auditor] = false;
        emit AuditorRevoked(auditor);
    }

    /**
     * @notice 提交审计报告
     * @param orgName 被审计机构名称
     * @param period 审计期间
     * @param dataHash 关联数据哈希
     * @param ipfsCid 完整报告IPFS地址
     */
    function submitReport(
        string memory orgName,
        string memory period,
        bytes32 dataHash,
        string memory ipfsCid
    ) external returns (uint256) {
        reportCounter++;
        reports[reportCounter] = AuditReport({
            id: reportCounter,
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
        
        emit ReportSubmitted(reportCounter, msg.sender, orgName, dataHash);
        return reportCounter;
    }

    /**
     * @notice 批准审计报告
     */
    function approveReport(uint256 reportId) external onlyAuditor {
        require(reports[reportId].status == ReportStatus.Pending, "Already resolved");
        reports[reportId].status = ReportStatus.Approved;
        reports[reportId].resolvedAt = block.timestamp;
        reports[reportId].auditor = msg.sender;
        emit ReportApproved(reportId, msg.sender);
    }

    /**
     * @notice 拒绝审计报告
     */
    function rejectReport(uint256 reportId, string memory reason) external onlyAuditor {
        require(reports[reportId].status == ReportStatus.Pending, "Already resolved");
        reports[reportId].status = ReportStatus.Rejected;
        reports[reportId].resolvedAt = block.timestamp;
        reports[reportId].rejectReason = reason;
        reports[reportId].auditor = msg.sender;
        emit ReportRejected(reportId, reason);
    }

    /**
     * @notice 获取报告状态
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
     */
    function getReport(uint256 reportId) external view returns (AuditReport memory) {
        return reports[reportId];
    }
}

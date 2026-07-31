// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title CarbonQuotaToken
 * @notice CQT 碳配额代币 — 按周期配额分配 / 排放核销 / 配额转让
 *         Carbon Quota Token (CQT) — period-based quota allocation, emission consumption, quota transfer
 * @dev 完全内联实现（无 OpenZeppelin 依赖）/ Fully inlined implementation (no OpenZeppelin dependency)
 *
 * ## 关键特性 / Key Features
 * - 按周期（如年度）配额管理：allocate / consume / getRemainingQuota
 *   Period-based (e.g. yearly) quota: allocate / consume / getRemainingQuota
 * - 企业之间可转让/出售同周期剩余配额（供碳市场撮合）
 *   Enterprises can transfer/sell remaining quota within the same period (for marketplace)
 * - 监管者（市环保局）专属分配/铸币权 / Regulator-only allocation/minting
 * - ERC20-like 聚合余额（balanceOf / totalSupply）与标准授权转移
 *   ERC20-like aggregate balance (balanceOf / totalSupply) with standard allowance transfers
 * - 暂停机制 / Emergency pause mechanism
 * - 重入防护（内联 OpenZeppelin 模式）/ Reentrancy guard (inlined OZ pattern)
 * - 完整边界检查 / Comprehensive boundary checks
 *
 * ## 语义说明 / Semantics
 * - quotas[addr][period] 表示某地址在某周期的**剩余**配额（可消费/可转让）
 *   quotas[addr][period] is the REMAINING quota of an address for a period (consumable/transferable)
 * - consumed[addr][period] 记录已核销（排放报告）量，供审计统计
 *   consumed[addr][period] tracks reported/consumed emissions for audit stats
 * - balanceOf 为所有周期剩余配额 + 通用余额之和（供钱包展示 / 市场托管）
 *   balanceOf is the sum of remaining quotas across periods plus any general balance
 */
contract CarbonQuotaToken {
    // ============ 状态变量 / State Variables ============

    // --- ERC20 基本信息 / Token Info ---
    string public name = "CarbonQuota";
    string public symbol = "CQT";
    uint8 public decimals = 0;
    uint256 public totalSupply;      // 剩余配额总量（含通用余额）/ Total remaining quota supply

    // --- 核心映射 / Core Mappings ---
    mapping(address => uint256) public balanceOf;                        // 聚合余额 / Aggregate balance
    mapping(address => mapping(address => uint256)) public allowance;    // 通用授权 (owner => spender => amount)
    // 周期授权 (owner => spender => period => amount) / Period allowance
    mapping(address => mapping(address => mapping(uint256 => uint256))) public periodAllowance;

    /// @notice (地址 => 周期 => 剩余配额) / (address => period => remaining quota)
    mapping(address => mapping(uint256 => uint256)) public quotas;
    /// @notice (地址 => 周期 => 已核销量) / (address => period => consumed amount)
    mapping(address => mapping(uint256 => uint256)) public consumed;

    // --- 权限 / Access Control ---
    address public owner;            // 合约部署者 / Deployer
    address public regulator;        // 监管者（市环保局）/ Regulator (city environmental bureau)

    // --- 暂停机制 / Pause Mechanism ---
    bool public paused;

    // --- 重入防护 / Reentrancy Guard ---
    uint256 private _status;
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    // ============ 事件 / Events ============

    // --- ERC20 事件 / ERC20 Events ---
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    /// @param owner 授权者 / Owner
    /// @param spender 被授权者 / Spender
    /// @param period 周期 / Period
    /// @param value 授权额度 / Allowance amount
    event PeriodApproval(address indexed owner, address indexed spender, uint256 indexed period, uint256 value);
    /// @param to 铸币接收者 / Mint recipient
    /// @param amount 铸币数量 / Minted amount
    event Minted(address indexed to, uint256 amount);

    // --- 配额事件 / Quota Events ---
    /// @param enterprise 企业 / Enterprise
    /// @param period 周期 / Period
    /// @param amount 分配数量 / Allocated amount
    event QuotaAllocated(address indexed enterprise, uint256 indexed period, uint256 amount);
    /// @param enterprise 企业 / Enterprise
    /// @param period 周期 / Period
    /// @param amount 核销数量 / Consumed amount
    event QuotaConsumed(address indexed enterprise, uint256 indexed period, uint256 amount);
    /// @param from 转出方 / Sender
    /// @param to 转入方 / Recipient
    /// @param amount 转让数量 / Transferred amount
    /// @param period 周期 / Period
    event QuotaTransferred(address indexed from, address indexed to, uint256 amount, uint256 indexed period);

    // --- 配置与暂停事件 / Config & Pause Events ---
    /// @param oldRegulator 旧监管者 / Old regulator
    /// @param newRegulator 新监管者 / New regulator
    event RegulatorUpdated(address indexed oldRegulator, address indexed newRegulator);
    /// @param account 触发暂停的账户 / Account that paused
    event Paused(address indexed account);
    /// @param account 触发恢复的账户 / Account that unpaused
    event Unpaused(address indexed account);

    // ============ 修饰器 / Modifiers ============

    /// @dev 仅 owner 可调用 / Owner only
    modifier onlyOwner() {
        require(msg.sender == owner, "CQT: Only owner");
        _;
    }

    /// @dev 仅监管者可调用 / Regulator only
    modifier onlyRegulator() {
        require(msg.sender == regulator, "CQT: Only regulator");
        _;
    }

    /// @dev 合约未暂停时可用 / When contract is not paused
    modifier whenNotPaused() {
        require(!paused, "CQT: Paused");
        _;
    }

    /// @dev 合约暂停时可用 / When contract is paused
    modifier whenPaused() {
        require(paused, "CQT: Not paused");
        _;
    }

    /// @dev 重入防护锁（内联 OpenZeppelin 模式）/ Reentrancy guard (inlined OZ pattern)
    modifier nonReentrant() {
        require(_status != _ENTERED, "CQT: ReentrancyGuard: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    // ============ 构造函数 / Constructor ============

    /**
     * @notice 部署合约，初始化 owner 与初始 regulator
     *         Deploy contract, initialize owner and initial regulator
     * @dev 部署者即 owner，同时兼任初始 regulator
     *      Deployer is owner and the initial regulator
     */
    constructor() {
        owner = msg.sender;
        regulator = msg.sender;
        _status = _NOT_ENTERED;
    }

    // ============ 暂停控制 / Pause Control ============

    /**
     * @notice 紧急暂停合约 / Pause the contract
     * @dev 仅 owner 可在未暂停时调用 / Only owner when not paused
     */
    function pause() external onlyOwner whenNotPaused {
        paused = true;
        emit Paused(msg.sender);
    }

    /**
     * @notice 恢复合约 / Unpause the contract
     * @dev 仅 owner 可在暂停时调用 / Only owner when paused
     */
    function unpause() external onlyOwner whenPaused {
        paused = false;
        emit Unpaused(msg.sender);
    }

    // ============ 权限管理 / Role Management ============

    /**
     * @notice 更新监管者地址（仅 owner）
     *         Update the regulator address (owner only)
     * @param newRegulator 新监管者地址 / New regulator address
     */
    function setRegulator(address newRegulator) external onlyOwner {
        require(newRegulator != address(0), "CQT: Zero address");
        address oldRegulator = regulator;
        regulator = newRegulator;
        emit RegulatorUpdated(oldRegulator, newRegulator);
    }

    // ============ 分配与铸币 / Allocation & Minting ============

    /**
     * @notice 通用铸币（仅监管者，用于市场流动性等非周期场景）
     *         Generic mint (regulator only, for non-period scenarios such as market liquidity)
     * @dev 增加聚合余额与总供应，不绑定周期；
     *      企业合规排放核销请使用 allocate 绑定周期后 consume
     *      Increases aggregate balance & total supply without a period;
     *      for compliance consumption please use allocate (period-bound) then consume
     * @param to 接收地址 / Recipient address
     * @param amount 铸币数量 / Mint amount
     */
    function mint(address to, uint256 amount)
        external
        onlyRegulator
        whenNotPaused
        nonReentrant
    {
        require(to != address(0), "CQT: Zero address");
        require(amount > 0, "CQT: Zero amount");

        totalSupply += amount;
        balanceOf[to] += amount;
        emit Minted(to, amount);
        emit Transfer(address(0), to, amount);
    }

    /**
     * @notice 按周期分配碳配额（仅监管者）
     *         Allocate carbon quota for a period (regulator only)
     * @dev 例如每年向企业分配年度排放配额；分配即铸币并绑定周期
     *      e.g. allocate yearly emission quota to enterprises; allocation mints and binds the period
     * @param enterprise 企业地址 / Enterprise address
     * @param period 配额周期（如 2026）/ Quota period (e.g. 2026)
     * @param amount 分配数量 / Allocated amount
     */
    function allocate(address enterprise, uint256 period, uint256 amount)
        external
        onlyRegulator
        whenNotPaused
        nonReentrant
    {
        require(enterprise != address(0), "CQT: Zero address");
        require(amount > 0, "CQT: Zero amount");

        quotas[enterprise][period] += amount;
        balanceOf[enterprise] += amount;
        totalSupply += amount;

        emit QuotaAllocated(enterprise, period, amount);
        emit Transfer(address(0), enterprise, amount);
    }

    // ============ 排放核销 / Consumption ============

    /**
     * @notice 企业上报排放并核销对应周期配额
     *         Enterprise reports emissions and consumes quota of the period
     * @dev 仅企业自身或监管者可调用；核销后配额减少，用于合规审计
     *      Only the enterprise itself or the regulator may call; consumed quota decreases for audit
     * @param enterprise 企业地址 / Enterprise address
     * @param period 配额周期 / Quota period
     * @param amount 核销数量（不得超出剩余配额）/ Consumed amount (cannot exceed remaining quota)
     */
    function consume(address enterprise, uint256 period, uint256 amount)
        external
        whenNotPaused
        nonReentrant
    {
        require(msg.sender == enterprise || msg.sender == regulator, "CQT: Not authorized");
        require(amount > 0, "CQT: Zero amount");
        require(quotas[enterprise][period] >= amount, "CQT: Insufficient quota");

        quotas[enterprise][period] -= amount;
        consumed[enterprise][period] += amount;
        balanceOf[enterprise] -= amount;
        totalSupply -= amount;

        emit QuotaConsumed(enterprise, period, amount);
        emit Transfer(enterprise, address(0), amount);
    }

    // ============ 配额转让 / Quota Transfer ============

    /**
     * @notice 内部周期配额转移逻辑 / Internal period quota transfer logic
     * @param from 转出方 / Sender
     * @param to 转入方 / Recipient
     * @param amount 转让数量 / Transferred amount
     * @param period 周期 / Period
     */
    function _transferQuota(address from, address to, uint256 amount, uint256 period) private {
        require(to != address(0), "CQT: Zero address");
        require(amount > 0, "CQT: Zero amount");
        require(quotas[from][period] >= amount, "CQT: Insufficient quota");

        quotas[from][period] -= amount;
        quotas[to][period] += amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;

        emit QuotaTransferred(from, to, amount, period);
        emit Transfer(from, to, amount);
    }

    /**
     * @notice 企业自主转让自身同周期剩余配额（可出售给市场）
     *         Enterprise transfers its own remaining quota within a period (e.g. sell to marketplace)
     * @dev 仅允许转出自身配额 / Only self quota may be transferred
     * @param from 转出方（必须为调用者）/ Sender (must be the caller)
     * @param to 转入方 / Recipient
     * @param amount 转让数量 / Transferred amount
     * @param period 周期 / Period
     */
    function transferQuota(address from, address to, uint256 amount, uint256 period)
        external
        whenNotPaused
        nonReentrant
    {
        require(from == msg.sender, "CQT: Only transfer own quota");
        _transferQuota(from, to, amount, period);
    }

    /**
     * @notice 授权第三方在某周期代为转移配额（供市场撮合使用）
     *         Approve a spender to move quota of a period on behalf (for marketplace)
     * @param spender 被授权地址 / Spender address
     * @param period 配额周期 / Quota period
     * @param amount 授权额度 / Allowance amount
     * @return success 是否成功 / Whether approval succeeded
     */
    function approve(address spender, uint256 period, uint256 amount)
        external
        whenNotPaused
        returns (bool)
    {
        require(spender != address(0), "CQT: Zero address");

        periodAllowance[msg.sender][spender][period] = amount;
        emit PeriodApproval(msg.sender, spender, period, amount);
        return true;
    }

    /**
     * @notice 依据周期授权代转配额（市场合约从卖方托管配额）
     *         Transfer quota by period allowance (marketplace escrows the seller's quota)
     * @param from 转出方 / Sender
     * @param to 转入方 / Recipient
     * @param amount 转让数量 / Transferred amount
     * @param period 周期 / Period
     */
    function transferQuotaFrom(address from, address to, uint256 amount, uint256 period)
        external
        whenNotPaused
        nonReentrant
    {
        require(from != address(0) && to != address(0), "CQT: Zero address");
        require(periodAllowance[from][msg.sender][period] >= amount, "CQT: Period allowance exceeded");

        periodAllowance[from][msg.sender][period] -= amount;
        _transferQuota(from, to, amount, period);
    }

    // ============ 标准 ERC20 转移 / Standard ERC20 Transfers ============

    /**
     * @notice 转移聚合余额（通用 ERC20 语义）
     *         Transfer aggregate balance (generic ERC20 semantics)
     * @param to 接收地址 / Recipient address
     * @param amount 转移数量 / Transfer amount
     * @return success 是否成功 / Whether transfer succeeded
     */
    function transfer(address to, uint256 amount)
        external
        whenNotPaused
        nonReentrant
        returns (bool)
    {
        require(to != address(0), "CQT: Zero address");
        require(amount > 0, "CQT: Zero amount");
        require(balanceOf[msg.sender] >= amount, "CQT: Insufficient balance");

        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    /**
     * @notice 通用授权（无周期） / Generic approval (no period)
     * @param spender 被授权地址 / Spender address
     * @param amount 授权额度 / Allowance amount
     * @return success 是否成功 / Whether approval succeeded
     */
    function approve(address spender, uint256 amount)
        external
        whenNotPaused
        returns (bool)
    {
        require(spender != address(0), "CQT: Zero address");

        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /**
     * @notice 通用代理转移（无周期） / Generic transferFrom (no period)
     * @param from 源地址 / Source address
     * @param to 目标地址 / Destination address
     * @param amount 转移数量 / Transfer amount
     * @return success 是否成功 / Whether transferFrom succeeded
     */
    function transferFrom(address from, address to, uint256 amount)
        external
        whenNotPaused
        nonReentrant
        returns (bool)
    {
        require(from != address(0) && to != address(0), "CQT: Zero address");
        require(amount > 0, "CQT: Zero amount");
        require(allowance[from][msg.sender] >= amount, "CQT: Allowance exceeded");
        require(balanceOf[from] >= amount, "CQT: Insufficient balance");

        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }

    // ============ 视图函数 / Views ============

    /**
     * @notice 查询某地址某周期的剩余配额
     *         Get the remaining quota of an address for a period
     * @param enterprise 企业地址 / Enterprise address
     * @param period 配额周期 / Quota period
     * @return 剩余配额 / Remaining quota
     */
    function getRemainingQuota(address enterprise, uint256 period)
        external
        view
        returns (uint256)
    {
        return quotas[enterprise][period];
    }

    /**
     * @notice 查询某地址某周期已核销（排放）量
     *         Get the consumed (reported emission) amount of an address for a period
     * @param enterprise 企业地址 / Enterprise address
     * @param period 配额周期 / Quota period
     * @return 已核销量 / Consumed amount
     */
    function getConsumed(address enterprise, uint256 period)
        external
        view
        returns (uint256)
    {
        return consumed[enterprise][period];
    }

    /**
     * @notice 查询某地址聚合配额余额 / Get an address's aggregate quota balance
     * @param account 地址 / Address
     * @return 聚合余额 / Aggregate balance
     */
    function quotaBalanceOf(address account) external view returns (uint256) {
        return balanceOf[account];
    }
}

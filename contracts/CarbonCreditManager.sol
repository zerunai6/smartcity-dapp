// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title CarbonCreditManager
 * @notice 碳信用管理合约 — 发行/交易/销毁/质押碳信用代币 (ERC20-like)
 *         Carbon Credit Management Contract — Mint/Trade/Retire/Stake Carbon Credit Tokens
 * @dev 实现完整 CC 生命周期：铸造、转账、授权、代理转账、销毁、交易、费用、质押
 *       Implements full CC lifecycle: mint, transfer, approve, transferFrom, retire, trade, fees, staking
 *
 * ## 关键特性 / Key Features
 * - ERC20-like 代币标准 / ERC20-like token standard
 * - 0.5% 交易手续费，自动归集到 treasury / 0.5% transaction fee to treasury
 * - 质押挖矿：质押 CC 获得奖励 / Staking: stake CC to earn rewards
 * - 紧急暂停机制 / Emergency pause mechanism
 * - 重入防护 / Reentrancy guard
 * - 完整的边界检查 / Comprehensive boundary checks
 */
contract CarbonCreditManager {
    // ============ 类型定义 / Type Definitions ============

    /// @notice 质押信息结构体 / Staking info structure
    struct StakeInfo {
        uint256 amount;       // 质押数量 / Staked amount
        uint256 stakedAt;     // 质押时间 / Timestamp when staked
        uint256 rewardDebt;   // 奖励债务（用于精确计算） / Reward debt for accurate calculation
    }

    // ============ 状态变量 / State Variables ============

    // --- ERC20 基本信息 / Token Info ---
    string public name = "CarbonCredit";
    string public symbol = "CC";
    uint8 public decimals = 0;
    uint256 public totalSupply;

    // --- 核心映射 / Core Mappings ---
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => StakeInfo) public stakes;
    address[] private _stakers;       // 所有质押者列表 / List of all stakers

    // --- 销毁统计 / Retirement Stats ---
    uint256 public totalRetired;

    // --- 权限 / Access Control ---
    address public owner;

    // --- 费用机制 / Fee Mechanism ---
    address public treasury;              // 费用归集地址 / Fee collection address
    uint256 public feeRate = 50;          // 0.5% (基点, 10000 = 100%) / Basis points
    uint256 public constant FEE_DENOMINATOR = 10000;

    // --- 质押奖励 / Staking Rewards ---
    uint256 public rewardRate = 10;       // 每单位质押每日奖励基数 / Daily reward rate per unit of stake (basis points)
    uint256 public totalStaked;           // 总质押量 / Total staked amount
    uint256 public rewardPerTokenStored;  // 每单位质押累计奖励 / Accumulated reward per staked token
    uint256 public lastUpdateTime;        // 上次更新时间 / Last reward update time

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

    // --- 碳信用特有事件 / CC-specific Events ---
    /// @param to 接收地址 / Recipient address
    /// @param amount 发行数量 / Mint amount
    /// @param reason 发行原因 / Mint reason
    event CreditIssued(address indexed to, uint256 amount, string reason);
    /// @param from 销毁者地址 / Retirer address
    /// @param amount 销毁数量 / Retired amount
    /// @param reason 销毁原因 / Retirement reason
    event CreditRetired(address indexed from, uint256 amount, string reason);
    /// @param seller 卖方 / Seller
    /// @param buyer 买方 / Buyer
    /// @param amount 交易数量 / Trade amount
    event CreditTraded(address indexed seller, address indexed buyer, uint256 amount);

    // --- 费用事件 / Fee Events ---
    /// @param from 付费地址 / Payer
    /// @param amount 费用金额 / Fee amount
    /// @param treasury 归集地址 / Treasury address
    event FeeCollected(address indexed from, uint256 amount, address indexed treasury);
    /// @param oldTreasury 旧地址 / Old treasury
    /// @param newTreasury 新地址 / New treasury
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    /// @param oldRate 旧费率 / Old fee rate
    /// @param newRate 新费率 / New fee rate
    event FeeRateUpdated(uint256 oldRate, uint256 newRate);

    // --- 质押事件 / Staking Events ---
    /// @param user 质押者 / Staker
    /// @param amount 质押数量 / Staked amount
    event Staked(address indexed user, uint256 amount);
    /// @param user 解质押者 / Unstaker
    /// @param amount 解质押数量 / Unstaked amount
    event Unstaked(address indexed user, uint256 amount);
    /// @param user 领取者 / Claimer
    /// @param reward 奖励数量 / Reward amount
    event RewardClaimed(address indexed user, uint256 reward);
    /// @param newRate 新奖励率 / New reward rate
    event RewardRateUpdated(uint256 newRate);

    // --- 暂停事件 / Pause Events ---
    /// @param account 触发暂停的账户 / Account that paused
    event Paused(address indexed account);
    /// @param account 触发恢复的账户 / Account that unpaused
    event Unpaused(address indexed account);

    // ============ 修饰器 / Modifiers ============

    /// @dev 限制只有 owner 可调用 / Restrict to owner only
    modifier onlyOwner() {
        require(msg.sender == owner, "CarbonCredit: Only owner");
        _;
    }

    /// @dev 合约未暂停时可用 / When contract is not paused
    modifier whenNotPaused() {
        require(!paused, "CarbonCredit: Paused");
        _;
    }

    /// @dev 合约暂停时可用 / When contract is paused
    modifier whenPaused() {
        require(paused, "CarbonCredit: Not paused");
        _;
    }

    /// @dev 重入防护锁 / Reentrancy guard
    modifier nonReentrant() {
        require(_status != _ENTERED, "CarbonCredit: ReentrancyGuard: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    // ============ 构造函数 / Constructor ============

    /**
     * @notice 部署合约，初始化 owner 和 treasury
     *         Deploy contract, initialize owner and treasury
     * @dev 部署者即 owner，同时也是初始 treasury
     *      Deployer is owner and initial treasury
     */
    constructor() {
        owner = msg.sender;
        treasury = msg.sender;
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

    // ============ 铸币 / Minting ============

    /**
     * @notice 发行碳信用：企业每减排 1 吨 CO₂ → 获得 1 CC
     *         Issue carbon credits: 1 ton CO₂ reduced → 1 CC minted
     * @dev 仅 owner 可调用，发行量必须大于 0
     *      Only owner can call, amount must be > 0
     * @param to 接收地址 / Recipient address
     * @param amount 发行数量（对应减排吨数） / Amount (corresponding to tons reduced)
     * @param reason 发行原因说明 / Reason for issuance
     */
    function issueCredit(address to, uint256 amount, string memory reason)
        external
        onlyOwner
        whenNotPaused
        nonReentrant
    {
        require(to != address(0), "CarbonCredit: Zero address");
        require(amount > 0, "CarbonCredit: Zero amount");
        require(bytes(reason).length > 0, "CarbonCredit: Empty reason");

        totalSupply += amount;
        balanceOf[to] += amount;
        _updateRewardForStakers(amount);

        emit CreditIssued(to, amount, reason);
        emit Transfer(address(0), to, amount);
    }

    // ============ 转账 / Transfers ============

    /**
     * @notice 转移碳信用代币（含 0.5% 手续费）
     *         Transfer CC tokens (with 0.5% fee)
     * @dev amount 必须大于 0，接收地址不能为零地址
     *      amount must be > 0, recipient cannot be zero address
     * @param to 接收地址 / Recipient address
     * @param amount 转账数量（含手续费） / Transfer amount (fee deducted internally)
     * @return success 是否成功 / Whether transfer succeeded
     */
    function transfer(address to, uint256 amount)
        external
        whenNotPaused
        nonReentrant
        returns (bool)
    {
        require(to != address(0), "CarbonCredit: Zero address");
        require(amount > 0, "CarbonCredit: Zero amount");
        require(balanceOf[msg.sender] >= amount, "CarbonCredit: Insufficient balance");

        uint256 fee = _calculateFee(amount);
        uint256 netAmount = amount - fee;

        balanceOf[msg.sender] -= amount;
        if (fee > 0) {
            balanceOf[treasury] += fee;
            emit FeeCollected(msg.sender, fee, treasury);
        }
        balanceOf[to] += netAmount;

        _updateRewardForStakers(amount);

        emit Transfer(msg.sender, to, netAmount);
        return true;
    }

    /**
     * @notice 授权第三方使用碳信用
     *         Approve spender to use CC on behalf
     * @param spender 被授权地址 / Spender address
     * @param amount 授权额度 / Allowance amount
     * @return success 是否成功 / Whether approval succeeded
     */
    function approve(address spender, uint256 amount)
        external
        whenNotPaused
        returns (bool)
    {
        require(spender != address(0), "CarbonCredit: Zero address");

        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /**
     * @notice 代理转移（从授权方转移代币，含 0.5% 手续费）
     *         TransferFrom approved tokens (with 0.5% fee)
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
        require(from != address(0), "CarbonCredit: Zero from");
        require(to != address(0), "CarbonCredit: Zero to");
        require(amount > 0, "CarbonCredit: Zero amount");
        require(allowance[from][msg.sender] >= amount, "CarbonCredit: Allowance exceeded");
        require(balanceOf[from] >= amount, "CarbonCredit: Insufficient balance");

        allowance[from][msg.sender] -= amount;

        uint256 fee = _calculateFee(amount);
        uint256 netAmount = amount - fee;

        balanceOf[from] -= amount;
        if (fee > 0) {
            balanceOf[treasury] += fee;
            emit FeeCollected(from, fee, treasury);
        }
        balanceOf[to] += netAmount;

        _updateRewardForStakers(amount);

        emit Transfer(from, to, netAmount);
        return true;
    }

    // ============ 销毁 / Retirement ============

    /**
     * @notice 销毁碳信用以抵消排放（链上永久记录，不可逆）
     *         Retire CC to offset emissions (permanent on-chain record, irreversible)
     * @dev amount 必须大于 0，且不能超过持有者余额
     *      amount must be > 0 and cannot exceed holder's balance
     * @param amount 销毁数量 / Amount to retire
     * @param reason 抵消原因（如：抵消 2026Q3 排放） / Offset reason (e.g. offset 2026Q3 emissions)
     * @return success 是否成功 / Whether retirement succeeded
     */
    function retire(uint256 amount, string memory reason)
        external
        whenNotPaused
        nonReentrant
        returns (bool)
    {
        require(amount > 0, "CarbonCredit: Zero amount");
        require(balanceOf[msg.sender] >= amount, "CarbonCredit: Insufficient balance");
        require(bytes(reason).length > 0, "CarbonCredit: Empty reason");

        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
        totalRetired += amount;

        emit CreditRetired(msg.sender, amount, reason);
        emit Transfer(msg.sender, address(0), amount);
        return true;
    }

    // ============ 交易 / Trading ============

    /**
     * @notice 碳信用交易：买方直接调用，从卖方购买 CC（含 0.5% 手续费）
     *         Trade CC: buyer calls, purchases from seller (with 0.5% fee)
     * @dev 买方支付 gas，代币从 seller 转移到 buyer
     *      Buyer pays gas, tokens transferred from seller to buyer
     * @param seller 卖方地址 / Seller address
     * @param amount 交易数量 / Trade amount
     */
    function tradeCredit(address seller, uint256 amount)
        external
        whenNotPaused
        nonReentrant
    {
        require(seller != address(0), "CarbonCredit: Zero seller");
        require(seller != msg.sender, "CarbonCredit: Cannot trade with self");
        require(amount > 0, "CarbonCredit: Zero amount");
        require(balanceOf[seller] >= amount, "CarbonCredit: Seller insufficient balance");

        uint256 fee = _calculateFee(amount);
        uint256 netAmount = amount - fee;

        balanceOf[seller] -= amount;
        if (fee > 0) {
            balanceOf[treasury] += fee;
            emit FeeCollected(seller, fee, treasury);
        }
        balanceOf[msg.sender] += netAmount;

        _updateRewardForStakers(amount);

        emit Transfer(seller, msg.sender, netAmount);
        emit CreditTraded(seller, msg.sender, amount);
    }

    // ============ 费用管理 / Fee Management ============

    /**
     * @notice 计算交易手续费 / Calculate transaction fee
     * @param amount 交易金额 / Transaction amount
     * @return fee 手续费金额 / Fee amount
     */
    function _calculateFee(uint256 amount) private view returns (uint256) {
        return (amount * feeRate) / FEE_DENOMINATOR;
    }

    /**
     * @notice 更新国库地址（仅 owner）
     *         Update treasury address (owner only)
     * @param newTreasury 新国库地址 / New treasury address
     */
    function updateTreasury(address newTreasury) external onlyOwner {
        require(newTreasury != address(0), "CarbonCredit: Zero address");
        address oldTreasury = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(oldTreasury, newTreasury);
    }

    /**
     * @notice 更新手续费率（仅 owner）
     *         Update fee rate (owner only)
     * @param newFeeRate 新费率（基点，如 50 = 0.5%） / New fee rate in basis points
     */
    function updateFeeRate(uint256 newFeeRate) external onlyOwner {
        require(newFeeRate <= 1000, "CarbonCredit: Fee rate too high (max 10%)");
        uint256 oldRate = feeRate;
        feeRate = newFeeRate;
        emit FeeRateUpdated(oldRate, newFeeRate);
    }

    // ============ 质押 / Staking ============

    /**
     * @notice 更新奖励累积状态
     *         Update reward accrual state
     */
    function _updateReward() private {
        if (totalStaked == 0) {
            rewardPerTokenStored = 0;
        } else {
            uint256 timeDelta = block.timestamp - lastUpdateTime;
            uint256 reward = (timeDelta * rewardRate * totalStaked) / FEE_DENOMINATOR;
            rewardPerTokenStored += reward / totalStaked;
        }
        lastUpdateTime = block.timestamp;
    }

    /**
     * @notice 当总供应变化时更新奖励系数
     *         Update reward factor when total supply changes
     * @param amount 变化量 / Delta amount
     */
    function _updateRewardForStakers(uint256 amount) private {
        if (totalStaked > 0 && amount > 0) {
            _updateReward();
        }
    }

    /**
     * @notice 获取用户待领取奖励 / Get pending reward for a user
     * @param user 用户地址 / User address
     * @return 待领取奖励数量 / Pending reward amount
     */
    function _earned(address user) private view returns (uint256) {
        StakeInfo storage stake = stakes[user];
        if (stake.amount == 0) return 0;

        uint256 currentRewardPerToken = rewardPerTokenStored;
        if (totalStaked > 0) {
            uint256 timeDelta = block.timestamp - lastUpdateTime;
            uint256 reward = (timeDelta * rewardRate * totalStaked) / FEE_DENOMINATOR;
            currentRewardPerToken += reward / totalStaked;
        }

        return (stake.amount * currentRewardPerToken) - stake.rewardDebt;
    }

    /**
     * @notice 质押 CC 代币以赚取奖励
     *         Stake CC tokens to earn rewards
     * @dev 必须先有足够的 CC 余额，质押不影响总供应
     *      Must have sufficient CC balance first; staking does not affect total supply
     * @param amount 质押数量 / Amount to stake
     */
    function stake(uint256 amount)
        external
        whenNotPaused
        nonReentrant
    {
        require(amount > 0, "CarbonCredit: Zero amount");
        require(balanceOf[msg.sender] >= amount, "CarbonCredit: Insufficient balance");

        _updateReward();

        balanceOf[msg.sender] -= amount;
        totalStaked += amount;

        if (stakes[msg.sender].amount == 0) {
            _stakers.push(msg.sender);
        }

        stakes[msg.sender].amount += amount;
        stakes[msg.sender].stakedAt = block.timestamp;
        stakes[msg.sender].rewardDebt = stakes[msg.sender].amount * rewardPerTokenStored;

        emit Staked(msg.sender, amount);
        emit Transfer(msg.sender, address(this), amount);
    }

    /**
     * @notice 解质押 CC 代币并领取奖励
     *         Unstake CC tokens and claim rewards
     * @param amount 解质押数量 / Amount to unstake
     */
    function unstake(uint256 amount)
        external
        whenNotPaused
        nonReentrant
    {
        require(amount > 0, "CarbonCredit: Zero amount");
        require(stakes[msg.sender].amount >= amount, "CarbonCredit: Insufficient staked amount");

        _updateReward();

        uint256 reward = _earned(msg.sender);

        stakes[msg.sender].amount -= amount;
        stakes[msg.sender].rewardDebt = stakes[msg.sender].amount * rewardPerTokenStored;
        totalStaked -= amount;

        balanceOf[msg.sender] += amount;

        if (reward > 0) {
            balanceOf[msg.sender] += reward;
            totalSupply += reward;
            emit RewardClaimed(msg.sender, reward);
        }

        emit Unstaked(msg.sender, amount);
        emit Transfer(address(this), msg.sender, amount);
    }

    /**
     * @notice 计算用户当前可领取的奖励（视图函数）
     *         Calculate user's pending reward (view function)
     * @param user 用户地址 / User address
     * @return 奖励数量 / Reward amount
     */
    function calculateReward(address user) external view returns (uint256) {
        return _earned(user);
    }

    /**
     * @notice 获取质押者总数 / Get total number of stakers
     * @return 质押者数量 / Number of stakers
     */
    function getStakerCount() external view returns (uint256) {
        return _stakers.length;
    }

    /**
     * @notice 更新奖励率（仅 owner）
     *         Update reward rate (owner only)
     * @param newRate 新奖励率（基点） / New reward rate (basis points)
     */
    function updateRewardRate(uint256 newRate) external onlyOwner {
        _updateReward();
        rewardRate = newRate;
        emit RewardRateUpdated(newRate);
    }

    // ============ 工具函数 / Utility Functions ============

    /**
     * @notice 获取合约中 CC 的总余额（用于质押池）
     *         Get total CC balance held by the contract (staking pool)
     * @return 合约余额 / Contract balance
     */
    function getContractBalance() external view returns (uint256) {
        return balanceOf[address(this)];
    }

    /**
     * @notice 获取当前累积的奖励信息
     *         Get current accumulated reward info
     * @return rewardPerToken 每单位质押奖励 / Reward per staked token
     * @return lastTime 上次更新时间 / Last update time
     */
    function getRewardInfo() external view returns (uint256 rewardPerToken, uint256 lastTime) {
        return (rewardPerTokenStored, lastUpdateTime);
    }
}


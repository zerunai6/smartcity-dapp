// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title SmartCityToken
 * @notice SCT 治理/质押代币 — 治理质押、质押奖励、作弊削减
 *         SmartCity Token (SCT) — governance/staking token with staking rewards & slashing
 * @dev 完全内联实现（无 OpenZeppelin 依赖）/ Fully inlined implementation (no OpenZeppelin dependency)
 *
 * ## 关键特性 / Key Features
 * - ERC20-like 代币标准：transfer / approve / transferFrom / burn
 * - 监管者（市环保局）专属铸币权 / Regulator-only minting (city environmental bureau)
 * - 治理质押挖矿：rewardPerTokenStored 累积奖励模型（Synthetix 风格）
 *   Staking: Synthetix-style accumulated reward model (rewardPerTokenStored + rewardDebt)
 * - 削减机制：挑战者 / 授权 slasher（如碳市场合约）可削减质押代币以惩罚数据作弊；
 *   被削减质押按比例奖励报告者，其余销毁（转至 address(0)）
 *   Slashing: challengers / authorized slashers slash staked tokens to punish data fraud;
 *   a configurable portion rewards the reporter, the rest is burned (sent to address(0))
 * - 暂停机制 / Emergency pause mechanism
 * - 重入防护（内联 OpenZeppelin 模式）/ Reentrancy guard (inlined OZ pattern)
 * - 完整边界检查 / Comprehensive boundary checks
 */
contract SmartCityToken {
    // ============ 类型定义 / Type Definitions ============

    /// @notice 质押信息结构体 / Staking info structure
    struct StakeInfo {
        uint256 amount;       // 质押数量 / Staked amount
        uint256 stakedAt;     // 质押时间 / Timestamp when staked
        uint256 rewardDebt;   // 奖励债务（精确奖励计算用）/ Reward debt for accurate reward calculation
    }

    // ============ 状态变量 / State Variables ============

    // --- ERC20 基本信息 / Token Info ---
    string public name = "SmartCity Token";
    string public symbol = "SCT";
    uint8 public decimals = 18;
    uint256 public totalSupply;

    // --- 核心映射 / Core Mappings ---
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => StakeInfo) public stakes;
    address[] private _stakers;      // 全部质押者列表 / List of all stakers

    // --- 权限 / Access Control ---
    address public owner;            // 合约部署者 / Deployer
    address public regulator;        // 监管者（市环保局）/ Regulator (city environmental bureau)

    // --- 削减角色 / Slash Roles ---
    mapping(address => bool) public challengers;   // 挑战者（可发起削减）/ Challengers (may initiate slashing)
    mapping(address => bool) public slashers;      // 授权削减合约/账户（如碳市场）/ Authorized slashers (e.g. marketplace)

    // --- 质押奖励 / Staking Rewards ---
    uint256 public rewardRate;            // 每秒奖励总量（SCT 原始单位）/ Total reward per second (raw SCT units)
    uint256 public totalStaked;           // 总质押量 / Total staked amount
    uint256 public rewardPerTokenStored;  // 每单位质押累计奖励（放大 1e18）/ Accumulated reward per staked token (scaled)
    uint256 public lastUpdateTime;        // 上次奖励更新时间 / Last reward update timestamp
    uint256 private constant REWARD_PRECISION = 1e18;  // 奖励精度 / Reward precision

    // --- 削减参数 / Slash Parameters ---
    uint256 public constant SLASH_BPS = 10000;        // 基点分母 / Basis point denominator (100% = 10000)
    uint256 public slashReporterBps = 5000;           // 报告者分成比例，默认 50% / Reporter cut, default 50%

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
    /// @param to 铸币接收者 / Mint recipient
    /// @param amount 铸币数量 / Minted amount
    event Minted(address indexed to, uint256 amount);

    // --- 质押事件 / Staking Events ---
    /// @param user 质押者 / Staker
    /// @param amount 质押数量 / Staked amount
    event Staked(address indexed user, uint256 amount);
    /// @param user 解质押者 / Unstaker
    /// @param amount 解质押数量 / Unstaked amount
    event Unstaked(address indexed user, uint256 amount);
    /// @param user 领取奖励者 / Reward claimer
    /// @param reward 奖励数量 / Reward amount
    event RewardClaimed(address indexed user, uint256 reward);
    /// @param target 被削减账户 / Slashed account
    /// @param amount 削减总量 / Total slashed amount
    /// @param reporter 报告者（获奖励）/ Reporter (rewarded)
    /// @param reporterReward 报告者奖励 / Reporter reward
    /// @param burned 销毁数量（转至 address(0)）/ Burned amount (sent to address(0))
    event Slashed(
        address indexed target,
        uint256 amount,
        address indexed reporter,
        uint256 reporterReward,
        uint256 burned
    );

    // --- 角色事件 / Role Events ---
    /// @param challenger 新增挑战者 / Added challenger
    event ChallengerAdded(address indexed challenger);
    /// @param challenger 移除挑战者 / Removed challenger
    event ChallengerRemoved(address indexed challenger);
    /// @param slasher 新增削减授权 / Added slasher
    event SlasherAdded(address indexed slasher);
    /// @param slasher 移除削减授权 / Removed slasher
    event SlasherRemoved(address indexed slasher);

    // --- 配置事件 / Config Events ---
    /// @param oldRegulator 旧监管者 / Old regulator
    /// @param newRegulator 新监管者 / New regulator
    event RegulatorUpdated(address indexed oldRegulator, address indexed newRegulator);
    /// @param newRate 新奖励率 / New reward rate
    event RewardRateUpdated(uint256 newRate);
    /// @param newBps 新报告者分成（基点）/ New reporter cut (basis points)
    event SlashReporterBpsUpdated(uint256 newBps);

    // --- 暂停事件 / Pause Events ---
    /// @param account 触发暂停的账户 / Account that paused
    event Paused(address indexed account);
    /// @param account 触发恢复的账户 / Account that unpaused
    event Unpaused(address indexed account);

    // ============ 修饰器 / Modifiers ============

    /// @dev 仅 owner 可调用 / Owner only
    modifier onlyOwner() {
        require(msg.sender == owner, "SCT: Only owner");
        _;
    }

    /// @dev 仅监管者可调用 / Regulator only
    modifier onlyRegulator() {
        require(msg.sender == regulator, "SCT: Only regulator");
        _;
    }

    /// @dev 合约未暂停时可用 / When contract is not paused
    modifier whenNotPaused() {
        require(!paused, "SCT: Paused");
        _;
    }

    /// @dev 合约暂停时可用 / When contract is paused
    modifier whenPaused() {
        require(paused, "SCT: Not paused");
        _;
    }

    /// @dev 重入防护锁（内联 OpenZeppelin 模式）/ Reentrancy guard (inlined OZ pattern)
    modifier nonReentrant() {
        require(_status != _ENTERED, "SCT: ReentrancyGuard: reentrant call");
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
        lastUpdateTime = block.timestamp;
        _status = _NOT_ENTERED;
    }

    // ============ 暂停控制 / Pause Control ============

    /**
     * @notice 紧急暂停合约（阻止除削减外的全部经济操作）
     *         Pause the contract (block all economic operations except slashing)
     * @dev 仅 owner 可在未暂停时调用 / Only owner when not paused
     *      削减不暂停，确保紧急情况下仍可执行惩罚 / Slashing stays live for emergency enforcement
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

    // ============ 角色管理 / Role Management ============

    /**
     * @notice 更新监管者地址（仅 owner）
     *         Update the regulator address (owner only)
     * @param newRegulator 新监管者地址 / New regulator address
     */
    function setRegulator(address newRegulator) external onlyOwner {
        require(newRegulator != address(0), "SCT: Zero address");
        address oldRegulator = regulator;
        regulator = newRegulator;
        emit RegulatorUpdated(oldRegulator, newRegulator);
    }

    /**
     * @notice 新增挑战者（仅 owner）
     *         Add an authorized challenger (owner only)
     * @dev 挑战者可发起削减（如举报数据造假）/ Challengers may initiate slashing challenges
     * @param challenger 挑战者地址 / Challenger address
     */
    function addChallenger(address challenger) external onlyOwner {
        require(challenger != address(0), "SCT: Zero address");
        require(!challengers[challenger], "SCT: Already challenger");
        challengers[challenger] = true;
        emit ChallengerAdded(challenger);
    }

    /**
     * @notice 移除挑战者（仅 owner）
     *         Remove an authorized challenger (owner only)
     * @param challenger 挑战者地址 / Challenger address
     */
    function removeChallenger(address challenger) external onlyOwner {
        require(challengers[challenger], "SCT: Not a challenger");
        challengers[challenger] = false;
        emit ChallengerRemoved(challenger);
    }

    /**
     * @notice 新增授权削减合约/账户（仅 owner）
     *         Add an authorized slasher contract/account (owner only)
     * @dev 例如碳市场合约需被授权才能对作弊企业执行削减
     *      e.g. the carbon marketplace contract needs this role to slash fraudulent enterprises
     * @param slasher 授权地址 / Address to authorize
     */
    function addSlasher(address slasher) external onlyOwner {
        require(slasher != address(0), "SCT: Zero address");
        require(!slashers[slasher], "SCT: Already slasher");
        slashers[slasher] = true;
        emit SlasherAdded(slasher);
    }

    /**
     * @notice 移除授权削减合约/账户（仅 owner）
     *         Remove an authorized slasher (owner only)
     * @param slasher 地址 / Address to revoke
     */
    function removeSlasher(address slasher) external onlyOwner {
        require(slashers[slasher], "SCT: Not a slasher");
        slashers[slasher] = false;
        emit SlasherRemoved(slasher);
    }

    // ============ 铸币 / Minting ============

    /**
     * @notice 内部铸币（奖励铸造与监管铸币共用）
     *         Internal mint (shared by reward minting and regulator minting)
     * @param to 接收地址 / Recipient address
     * @param amount 铸币数量 / Mint amount
     */
    function _mint(address to, uint256 amount) private {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Minted(to, amount);
        emit Transfer(address(0), to, amount);
    }

    /**
     * @notice 铸造 SCT（仅监管者，如发行治理奖励）
     *         Mint SCT (regulator only, e.g. governance incentives)
     * @dev 奖励铸造由奖励速率控制；此处为监管者主动铸币
     *      Reward minting is controlled by rewardRate; this is explicit regulator minting
     * @param to 接收地址 / Recipient address
     * @param amount 铸币数量 / Mint amount
     */
    function mint(address to, uint256 amount)
        external
        onlyRegulator
        whenNotPaused
        nonReentrant
    {
        require(to != address(0), "SCT: Zero address");
        require(amount > 0, "SCT: Zero amount");
        _mint(to, amount);
    }

    // ============ 转账 / Transfers ============

    /**
     * @notice 转移 SCT 代币 / Transfer SCT tokens
     * @param to 接收地址 / Recipient address
     * @param amount 转账数量 / Transfer amount
     * @return success 是否成功 / Whether transfer succeeded
     */
    function transfer(address to, uint256 amount)
        external
        whenNotPaused
        nonReentrant
        returns (bool)
    {
        require(to != address(0), "SCT: Zero address");
        require(amount > 0, "SCT: Zero amount");
        require(balanceOf[msg.sender] >= amount, "SCT: Insufficient balance");

        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    /**
     * @notice 授权第三方使用 SCT / Approve spender to use SCT
     * @param spender 被授权地址 / Spender address
     * @param amount 授权额度 / Allowance amount
     * @return success 是否成功 / Whether approval succeeded
     */
    function approve(address spender, uint256 amount)
        external
        whenNotPaused
        returns (bool)
    {
        require(spender != address(0), "SCT: Zero address");

        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /**
     * @notice 代理转移（从授权方转移代币）
     *         TransferFrom approved tokens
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
        require(from != address(0), "SCT: Zero from");
        require(to != address(0), "SCT: Zero to");
        require(amount > 0, "SCT: Zero amount");
        require(allowance[from][msg.sender] >= amount, "SCT: Allowance exceeded");
        require(balanceOf[from] >= amount, "SCT: Insufficient balance");

        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }

    /**
     * @notice 持有者销毁自身 SCT / Burn one's own SCT
     * @param amount 销毁数量 / Burn amount
     * @return success 是否成功 / Whether burn succeeded
     */
    function burn(uint256 amount)
        external
        whenNotPaused
        nonReentrant
        returns (bool)
    {
        require(amount > 0, "SCT: Zero amount");
        require(balanceOf[msg.sender] >= amount, "SCT: Insufficient balance");

        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
        emit Transfer(msg.sender, address(0), amount);
        return true;
    }

    // ============ 质押 / Staking ============

    /**
     * @notice 更新奖励累积状态（按流逝时间与奖励速率累积）
     *         Update the accumulated reward state based on elapsed time and reward rate
     */
    function _updateReward() private {
        if (totalStaked > 0) {
            uint256 timeDelta = block.timestamp - lastUpdateTime;
            rewardPerTokenStored += (timeDelta * rewardRate * REWARD_PRECISION) / totalStaked;
        }
        lastUpdateTime = block.timestamp;
    }

    /**
     * @notice 计算当前每单位质押累计奖励（含未入账部分）
     *         Current accumulated reward per staked token (including unaccounted time)
     * @return 每单位质押奖励（放大 1e18）/ Reward per staked token (scaled by 1e18)
     */
    function _currentRewardPerToken() private view returns (uint256) {
        if (totalStaked == 0) return rewardPerTokenStored;
        uint256 timeDelta = block.timestamp - lastUpdateTime;
        return rewardPerTokenStored + (timeDelta * rewardRate * REWARD_PRECISION) / totalStaked;
    }

    /**
     * @notice 计算用户待领取奖励 / Calculate a user's pending reward
     * @param user 用户地址 / User address
     * @return 待领取奖励数量 / Pending reward amount
     */
    function _earned(address user) private view returns (uint256) {
        StakeInfo storage s = stakes[user];
        if (s.amount == 0) return 0;
        return (s.amount * _currentRewardPerToken()) / REWARD_PRECISION - s.rewardDebt;
    }

    /**
     * @notice 质押 SCT 以赚取治理奖励
     *         Stake SCT to earn governance rewards
     * @dev 质押不改变总供应，代币转入合约质押池
     *      Staking does not change total supply; tokens move into the contract's staking pool
     * @param amount 质押数量 / Amount to stake
     */
    function stake(uint256 amount)
        external
        whenNotPaused
        nonReentrant
    {
        require(amount > 0, "SCT: Zero amount");
        require(balanceOf[msg.sender] >= amount, "SCT: Insufficient balance");

        _updateReward();

        balanceOf[msg.sender] -= amount;
        balanceOf[address(this)] += amount;
        totalStaked += amount;

        StakeInfo storage s = stakes[msg.sender];
        if (s.amount == 0) {
            _stakers.push(msg.sender);
        }
        s.amount += amount;
        s.stakedAt = block.timestamp;
        s.rewardDebt = (s.amount * rewardPerTokenStored) / REWARD_PRECISION;

        emit Staked(msg.sender, amount);
        emit Transfer(msg.sender, address(this), amount);
    }

    /**
     * @notice 解质押 SCT 并同步领取累计奖励
     *         Unstake SCT and claim accumulated rewards at the same time
     * @param amount 解质押数量 / Amount to unstake
     */
    function unstake(uint256 amount)
        external
        whenNotPaused
        nonReentrant
    {
        require(amount > 0, "SCT: Zero amount");
        require(stakes[msg.sender].amount >= amount, "SCT: Insufficient staked amount");

        _updateReward();

        uint256 reward = _earned(msg.sender);

        StakeInfo storage s = stakes[msg.sender];
        s.amount -= amount;
        s.rewardDebt = (s.amount * rewardPerTokenStored) / REWARD_PRECISION;
        totalStaked -= amount;

        balanceOf[address(this)] -= amount;
        balanceOf[msg.sender] += amount;

        if (reward > 0) {
            _mint(msg.sender, reward);
            emit RewardClaimed(msg.sender, reward);
        }

        emit Unstaked(msg.sender, amount);
        emit Transfer(address(this), msg.sender, amount);
    }

    /**
     * @notice 单独领取质押奖励（不解除质押）
     *         Claim staking rewards without unstaking
     */
    function claimRewards()
        external
        whenNotPaused
        nonReentrant
    {
        _updateReward();

        uint256 reward = _earned(msg.sender);
        if (reward > 0) {
            StakeInfo storage s = stakes[msg.sender];
            s.rewardDebt = (s.amount * rewardPerTokenStored) / REWARD_PRECISION;
            _mint(msg.sender, reward);
            emit RewardClaimed(msg.sender, reward);
        }
    }

    /**
     * @notice 查询用户当前待领取奖励（视图函数）
     *         Query a user's current pending reward (view function)
     * @param user 用户地址 / User address
     * @return 待领取奖励数量 / Pending reward amount
     */
    function pendingReward(address user) external view returns (uint256) {
        return _earned(user);
    }

    // ============ 削减 / Slashing ============

    /**
     * @notice 削减目标质押（报告者默认为调用者）
     *         Slash a target's stake (reporter defaults to the caller)
     * @dev 仅 owner / 挑战者 / 授权 slasher 可调用；可暂停期间执行
     *      Owner / challengers / authorized slashers only; callable even while paused
     * @param target 被削减账户 / Target account
     * @param amount 削减数量（不得超过其质押）/ Slash amount (cannot exceed target's stake)
     */
    function slash(address target, uint256 amount)
        external
        nonReentrant
    {
        _slash(target, amount, msg.sender);
    }

    /**
     * @notice 削减目标质押并指定报告者（供市场合约仲裁调用）
     *         Slash a target's stake and designate the reporter (for marketplace arbitration)
     * @dev 碳市场合约在确认作弊后调用此函数，为挑战者发放报告奖励
     *      The carbon marketplace calls this after confirming fraud to reward the challenger
     * @param target 被削减账户 / Target account
     * @param amount 削减数量 / Slash amount
     * @param reporter 报告者（获奖励）/ Reporter (rewarded)
     */
    function slashTo(address target, uint256 amount, address reporter)
        external
        nonReentrant
    {
        _slash(target, amount, reporter);
    }

    /**
     * @notice 内部削减逻辑 / Internal slashing logic
     * @dev 削减部分按 slashReporterBps 奖励报告者，其余销毁（转至 address(0)）
     *      A portion (slashReporterBps) rewards the reporter; the rest is burned to address(0)
     */
    function _slash(address target, uint256 amount, address reporter) private {
        require(
            msg.sender == owner || challengers[msg.sender] || slashers[msg.sender],
            "SCT: Not authorized to slash"
        );
        require(target != address(0), "SCT: Zero target");
        require(reporter != address(0), "SCT: Zero reporter");
        require(amount > 0, "SCT: Zero amount");

        StakeInfo storage s = stakes[target];
        require(s.amount >= amount, "SCT: Insufficient stake");

        _updateReward();

        // 移除被削减的质押，并重算剩余质押的奖励债务 / Remove slashed stake, recompute reward debt
        s.amount -= amount;
        s.rewardDebt = (s.amount * rewardPerTokenStored) / REWARD_PRECISION;
        totalStaked -= amount;
        balanceOf[address(this)] -= amount;

        // 按比例分配：报告者奖励 + 销毁 / Split: reporter reward + burn
        uint256 reporterReward = (amount * slashReporterBps) / SLASH_BPS;
        uint256 burned = amount - reporterReward;

        if (burned > 0) {
            totalSupply -= burned;
            emit Transfer(address(this), address(0), burned);
        }
        if (reporterReward > 0) {
            balanceOf[reporter] += reporterReward;
            emit Transfer(address(this), reporter, reporterReward);
        }

        emit Slashed(target, amount, reporter, reporterReward, burned);
    }

    // ============ 参数配置 / Configuration ============

    /**
     * @notice 更新每秒奖励速率（仅 owner）
     *         Update the per-second reward rate (owner only)
     * @dev 奖励由合约铸币提供（治理通胀），owner 应谨慎管理
     *      Rewards are minted by the contract (governance inflation); owner should manage carefully
     * @param newRate 新奖励速率（SCT 原始单位/秒）/ New reward rate (raw SCT units per second)
     */
    function setRewardRate(uint256 newRate) external onlyOwner {
        _updateReward();
        rewardRate = newRate;
        emit RewardRateUpdated(newRate);
    }

    /**
     * @notice 更新削减时报告者分成比例（仅 owner）
     *         Update the reporter cut for slashing (owner only)
     * @param newBps 新比例（基点，如 5000 = 50%）/ New cut (basis points, 5000 = 50%)
     */
    function setSlashReporterBps(uint256 newBps) external onlyOwner {
        require(newBps <= SLASH_BPS, "SCT: Bps out of range");
        slashReporterBps = newBps;
        emit SlashReporterBpsUpdated(newBps);
    }

    // ============ 视图函数 / Views ============

    /**
     * @notice 查询用户质押数量 / Get a user's staked amount
     * @param user 用户地址 / User address
     * @return 质押数量 / Staked amount
     */
    function getStakeAmount(address user) external view returns (uint256) {
        return stakes[user].amount;
    }

    /**
     * @notice 查询完整质押信息 / Get full staking info
     * @param user 用户地址 / User address
     * @return amount 质押数量 / Staked amount
     * @return stakedAt 质押时间 / Stake timestamp
     * @return rewardDebt 奖励债务 / Reward debt
     */
    function getStakeInfo(address user)
        external
        view
        returns (uint256 amount, uint256 stakedAt, uint256 rewardDebt)
    {
        StakeInfo storage s = stakes[user];
        return (s.amount, s.stakedAt, s.rewardDebt);
    }

    /**
     * @notice 查询质押者总数 / Get the total number of stakers
     * @return 质押者数量 / Number of stakers
     */
    function getStakerCount() external view returns (uint256) {
        return _stakers.length;
    }

    /**
     * @notice 查询当前奖励累积状态 / Get current reward accrual state
     * @return rewardPerToken 每单位质押累计奖励 / Reward per staked token
     * @return lastTime 上次更新时间 / Last update time
     */
    function getRewardInfo() external view returns (uint256 rewardPerToken, uint256 lastTime) {
        return (rewardPerTokenStored, lastUpdateTime);
    }

    /**
     * @notice 查询合约质押池持有的 SCT 余额 / Get the SCT balance held by the staking pool
     * @return 质押池余额 / Staking pool balance
     */
    function getContractBalance() external view returns (uint256) {
        return balanceOf[address(this)];
    }
}

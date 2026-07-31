// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// ============ 外部接口定义 / External Interface Definitions ============

/// @notice SmartCityToken (SCT) 最小接口 / Minimal interface of SmartCityToken (SCT)
interface ISmartCityToken {
    /// @dev 查询用户质押数量 / Get a user's staked amount
    function getStakeAmount(address user) external view returns (uint256);
    /// @dev 削减质押并指定报告者 / Slash stake and designate the reporter
    function slashTo(address target, uint256 amount, address reporter) external;
}

/// @notice CarbonQuotaToken (CQT) 最小接口 / Minimal interface of CarbonQuotaToken (CQT)
interface IQuotaToken {
    /// @dev 依据周期授权代转配额（托管/交付） / Transfer quota by period allowance (escrow/delivery)
    function transferQuotaFrom(address from, address to, uint256 amount, uint256 period) external;
    /// @dev 转移自身周期配额（市场合约自身为 from 时适用） / Transfer own period quota
    function transferQuota(address from, address to, uint256 amount, uint256 period) external;
}

/// @notice 支付代币最小接口（SCT 或稳定币）/ Minimal interface of the payment token (SCT or a stablecoin)
interface IPaymentToken {
    /// @dev 从授权方扣款 / Pull payment from an approved sender
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    /// @dev 市场合约支付自身持有的代币 / Market pays out of its own held tokens
    function transfer(address to, uint256 amount) external returns (bool);
}

/**
 * @title CarbonMarketplace
 * @notice 碳配额撮合交易市场 + Slashing 仲裁
 *         Carbon quota order-book marketplace with slashing arbitration
 * @dev 完全内联实现（无 OpenZeppelin 依赖）/ Fully inlined implementation (no OpenZeppelin dependency)
 *
 * ## 交易流程 / Trading Flow
 * - placeSellOrder: 卖方将 CQT 托管（锁定）到市场，挂单出售
 *   Seller lists CQT for sale; the quota is escrowed (locked) in the marketplace
 * - buyOrder: 买方以 SCT（或稳定币）支付，获得对应周期 CQT 配额
 *   Buyer pays in SCT (or a stablecoin) and receives CQT quota of the period
 * - cancelOrder: 仅卖方可取消，返还托管的 CQT
 *   Only the seller may cancel; escrowed CQT is returned
 *
 * ## 仲裁流程 / Arbitration Flow
 * - challengeFraud: 授权挑战者（审计师）提交数据造假证据与质押保证金
 *   Authorized challengers (auditors) submit fraud evidence plus a challenge bond
 * - resolveChallenge(..., fraud=true): 企业 SCT 质押被削减，部分奖励挑战者，其余销毁
 *   Enterprise SCT stake is slashed; a portion rewards the challenger, the rest is burned
 * - resolveChallenge(..., fraud=false): 挑战被驳回，挑战者失去保证金（补偿企业）
 *   Challenge rejected; the challenger loses the bond (compensates the enterprise)
 *
 * ## 关键特性 / Key Features
 * - 订单簿撮合（挂单/吃单/撤单）/ Order-book matching (place/buy/cancel)
 * - 按周期 CQT 托管与交付 / Period-aware CQT escrow & delivery
 * - 数据造假仲裁与质押削减 / Data-fraud arbitration & stake slashing
 * - 暂停机制 / Emergency pause mechanism
 * - 重入防护（内联 OpenZeppelin 模式）/ Reentrancy guard (inlined OZ pattern)
 * - 完整边界检查 / Comprehensive boundary checks
 */
contract CarbonMarketplace {
    // ============ 类型定义 / Type Definitions ============

    /// @notice 挂单结构体 / Sell order structure
    struct Order {
        uint256 id;             // 订单 ID / Order ID
        address seller;         // 卖方 / Seller
        uint256 amount;         // 原始挂单数量 / Original listed amount
        uint256 remaining;      // 剩余可售数量 / Remaining sellable amount
        uint256 period;         // CQT 配额周期 / CQT quota period
        uint256 pricePerUnit;   // 单价（支付代币单位/每单位 CQT）/ Price per CQT unit
        bool active;            // 是否有效 / Is the order active
    }

    /// @notice 挑战状态枚举 / Challenge status enum
    enum ChallengeStatus { Pending, Approved, Rejected }

    /// @notice 挑战（仲裁）结构体 / Challenge (arbitration) structure
    struct Challenge {
        uint256 id;               // 挑战 ID / Challenge ID
        address target;           // 被挑战企业 / Target enterprise
        address challenger;       // 挑战者（审计师）/ Challenger (auditor)
        bytes32 evidenceHash;     // 证据哈希（数据造假）/ Evidence hash (data fraud)
        ChallengeStatus status;   // 挑战状态 / Challenge status
        uint256 createdAt;        // 发起时间 / Created timestamp
        uint256 resolvedAt;       // 裁决时间 / Resolved timestamp
    }

    // ============ 状态变量 / State Variables ============

    // --- 合约引用 / Contract References ---
    ISmartCityToken public sct;   // SmartCityToken (SCT) / 治理/质押代币
    IQuotaToken public cqt;       // CarbonQuotaToken (CQT) / 碳配额代币
    IPaymentToken public paymentToken;  // 支付代币（默认 SCT，可切换稳定币）/ Payment token (default SCT)

    // --- 权限 / Access Control ---
    address public owner;         // 合约部署者 / Deployer
    address public regulator;     // 监管者（市环保局）/ Regulator (city environmental bureau)

    // --- 订单簿 / Order Book ---
    Order[] public orders;                    // 全部订单 / All orders
    uint256 public orderCount;                // 订单总数 / Total order count
    uint256 public constant MAX_ORDERS = 100000;  // 订单上限（防滥用）/ Order cap (anti-abuse)

    // --- 挑战 / Challenges ---
    Challenge[] public challenges;            // 全部挑战 / All challenges
    uint256 public challengeCount;            // 挑战总数 / Total challenge count
    /// @notice 目标企业 => 待处理挑战 ID（0 表示无）/ target => pending challenge id (0 = none)
    mapping(address => uint256) public targetChallengeId;

    // --- 挑战者 / Challengers ---
    mapping(address => bool) public challengers;   // 授权挑战者（审计师）/ Authorized challengers (auditors)

    // --- 参数 / Parameters ---
    uint256 public challengeBond = 1000;      // 挑战保证金（SCT）/ Challenge bond in SCT
    uint256 public slashAmount = 5000;        // 确认作弊后削减的 SCT 量 / SCT slashed upon confirmed fraud

    // --- 暂停机制 / Pause Mechanism ---
    bool public paused;

    // --- 重入防护 / Reentrancy Guard ---
    uint256 private _status;
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    // ============ 事件 / Events ============

    // --- 订单事件 / Order Events ---
    /// @param orderId 订单 ID / Order ID
    /// @param seller 卖方 / Seller
    /// @param amount 挂单数量 / Listed amount
    /// @param period 配额周期 / Quota period
    /// @param pricePerUnit 单价 / Price per unit
    event OrderPlaced(uint256 indexed orderId, address indexed seller, uint256 amount, uint256 indexed period, uint256 pricePerUnit);
    /// @param orderId 订单 ID / Order ID
    /// @param seller 卖方 / Seller
    /// @param buyer 买方 / Buyer
    /// @param amount 成交数量 / Traded amount
    /// @param cost 成交金额 / Total cost
    /// @param period 配额周期 / Quota period
    event CarbonTraded(uint256 indexed orderId, address indexed seller, address indexed buyer, uint256 amount, uint256 cost, uint256 period);
    /// @param orderId 订单 ID / Order ID
    /// @param seller 卖方 / Seller
    /// @param refunded 返还的 CQT 数量 / Refunded CQT amount
    event OrderCancelled(uint256 indexed orderId, address indexed seller, uint256 refunded);

    // --- 挑战事件 / Challenge Events ---
    /// @param challengeId 挑战 ID / Challenge ID
    /// @param target 被挑战企业 / Target enterprise
    /// @param challenger 挑战者 / Challenger
    /// @param evidenceHash 证据哈希 / Evidence hash
    event ChallengeCreated(uint256 indexed challengeId, address indexed target, address indexed challenger, bytes32 evidenceHash);
    /// @param challengeId 挑战 ID / Challenge ID
    /// @param target 被挑战企业 / Target enterprise
    /// @param challenger 挑战者 / Challenger
    /// @param fraud 是否确认为作弊 / Whether fraud was confirmed
    /// @param slashedAmount 被削减的 SCT 数量 / SCT amount slashed
    event ChallengeResolved(uint256 indexed challengeId, address indexed target, address indexed challenger, bool fraud, uint256 slashedAmount);

    // --- 配置事件 / Config Events ---
    /// @param challenger 新增挑战者 / Added challenger
    event ChallengerAdded(address indexed challenger);
    /// @param challenger 移除挑战者 / Removed challenger
    event ChallengerRemoved(address indexed challenger);
    /// @param oldRegulator 旧监管者 / Old regulator
    /// @param newRegulator 新监管者 / New regulator
    event RegulatorUpdated(address indexed oldRegulator, address indexed newRegulator);
    /// @param oldToken 旧支付代币 / Old payment token
    /// @param newToken 新支付代币 / New payment token
    event PaymentTokenUpdated(address indexed oldToken, address indexed newToken);
    /// @param newBond 新保证金 / New challenge bond
    event ChallengeBondUpdated(uint256 newBond);
    /// @param newAmount 新削减量 / New slash amount
    event SlashAmountUpdated(uint256 newAmount);
    /// @param account 触发暂停的账户 / Account that paused
    event Paused(address indexed account);
    /// @param account 触发恢复的账户 / Account that unpaused
    event Unpaused(address indexed account);

    // ============ 修饰器 / Modifiers ============

    /// @dev 仅 owner 可调用 / Owner only
    modifier onlyOwner() {
        require(msg.sender == owner, "CMP: Only owner");
        _;
    }

    /// @dev 仅监管者可调用 / Regulator only
    modifier onlyRegulator() {
        require(msg.sender == regulator, "CMP: Only regulator");
        _;
    }

    /// @dev 仅 owner 或监管者可调用 / Owner or regulator only
    modifier onlyRegulatorOrOwner() {
        require(msg.sender == owner || msg.sender == regulator, "CMP: Not authorized");
        _;
    }

    /// @dev 合约未暂停时可用 / When contract is not paused
    modifier whenNotPaused() {
        require(!paused, "CMP: Paused");
        _;
    }

    /// @dev 合约暂停时可用 / When contract is paused
    modifier whenPaused() {
        require(paused, "CMP: Not paused");
        _;
    }

    /// @dev 重入防护锁（内联 OpenZeppelin 模式）/ Reentrancy guard (inlined OZ pattern)
    modifier nonReentrant() {
        require(_status != _ENTERED, "CMP: ReentrancyGuard: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    // ============ 构造函数 / Constructor ============

    /**
     * @notice 部署市场合约，绑定 SCT / CQT / 监管者
     *         Deploy the marketplace, binding SCT / CQT / regulator
     * @dev 部署者即 owner；支付代币默认使用 SCT，可后续切换稳定币
     *      Deployer is owner; payment token defaults to SCT and can be switched to a stablecoin later
     * @param _sct SmartCityToken 地址 / SmartCityToken address
     * @param _cqt CarbonQuotaToken 地址 / CarbonQuotaToken address
     * @param _regulator 监管者地址（市环保局）/ Regulator address (city environmental bureau)
     */
    constructor(address _sct, address _cqt, address _regulator) {
        require(_sct != address(0), "CMP: Zero sct");
        require(_cqt != address(0), "CMP: Zero cqt");
        require(_regulator != address(0), "CMP: Zero regulator");

        owner = msg.sender;
        regulator = _regulator;
        sct = ISmartCityToken(_sct);
        cqt = IQuotaToken(_cqt);
        paymentToken = IPaymentToken(_sct);
        _status = _NOT_ENTERED;
    }

    // ============ 暂停控制 / Pause Control ============

    /**
     * @notice 紧急暂停合约（阻止挂单/吃单/发起挑战）
     *         Pause the contract (block placing/buying orders and new challenges)
     * @dev 仅 owner 可在未暂停时调用 / Only owner when not paused
     *      仲裁裁决不暂停，确保紧急情况下仍可执行削减 / Arbitration stays live for enforcement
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
        require(newRegulator != address(0), "CMP: Zero address");
        address oldRegulator = regulator;
        regulator = newRegulator;
        emit RegulatorUpdated(oldRegulator, newRegulator);
    }

    /**
     * @notice 新增授权挑战者（审计师）（仅 owner 或监管者）
     *         Add an authorized challenger (auditor) — owner or regulator only
     * @param challenger 挑战者地址 / Challenger address
     */
    function addChallenger(address challenger) external onlyRegulatorOrOwner {
        require(challenger != address(0), "CMP: Zero address");
        require(!challengers[challenger], "CMP: Already challenger");
        challengers[challenger] = true;
        emit ChallengerAdded(challenger);
    }

    /**
     * @notice 移除授权挑战者（仅 owner 或监管者）
     *         Remove an authorized challenger — owner or regulator only
     * @param challenger 挑战者地址 / Challenger address
     */
    function removeChallenger(address challenger) external onlyRegulatorOrOwner {
        require(challengers[challenger], "CMP: Not a challenger");
        challengers[challenger] = false;
        emit ChallengerRemoved(challenger);
    }

    /**
     * @notice 更新支付代币地址（可切换为稳定币）（仅 owner 或监管者）
     *         Update the payment token (e.g. switch to a stablecoin) — owner or regulator only
     * @param newToken 新支付代币地址 / New payment token address
     */
    function setPaymentToken(address newToken) external onlyRegulatorOrOwner {
        require(newToken != address(0), "CMP: Zero address");
        address oldToken = address(paymentToken);
        paymentToken = IPaymentToken(newToken);
        emit PaymentTokenUpdated(oldToken, newToken);
    }

    /**
     * @notice 更新挑战保证金（仅 owner 或监管者）
     *         Update the challenge bond (owner or regulator only)
     * @param newBond 新保证金（SCT）/ New bond amount (SCT)
     */
    function setChallengeBond(uint256 newBond) external onlyRegulatorOrOwner {
        require(newBond > 0, "CMP: Zero bond");
        challengeBond = newBond;
        emit ChallengeBondUpdated(newBond);
    }

    /**
     * @notice 更新确认作弊后的削减量（仅 owner 或监管者）
     *         Update the slash amount upon confirmed fraud (owner or regulator only)
     * @param newAmount 新削减量（SCT）/ New slash amount (SCT)
     */
    function setSlashAmount(uint256 newAmount) external onlyRegulatorOrOwner {
        require(newAmount > 0, "CMP: Zero slash amount");
        slashAmount = newAmount;
        emit SlashAmountUpdated(newAmount);
    }

    // ============ 订单簿 / Order Book ============

    /**
     * @notice 挂单出售 CQT 配额（配额将被托管锁定到市场）
     *         List CQT quota for sale (quota is escrowed/locked in the marketplace)
     * @dev 卖方需先调用 cqt.approve(市场, 周期, amount) 授权托管
     *      Seller must first call cqt.approve(marketplace, period, amount) to authorize escrow
     * @param amount 挂单数量 / Listed amount
     * @param period 配额周期 / Quota period
     * @param pricePerUnit 单价（支付代币单位/每单位 CQT）/ Price per CQT unit in payment token units
     */
    function placeSellOrder(uint256 amount, uint256 period, uint256 pricePerUnit)
        external
        whenNotPaused
        nonReentrant
    {
        require(amount > 0, "CMP: Zero amount");
        require(pricePerUnit > 0, "CMP: Zero price");
        require(orderCount < MAX_ORDERS, "CMP: Order cap reached");

        // 从卖方托管（锁定）CQT 到市场 / Escrow (lock) CQT from seller into the marketplace
        cqt.transferQuotaFrom(msg.sender, address(this), amount, period);

        Order memory o = Order({
            id: orderCount,
            seller: msg.sender,
            amount: amount,
            remaining: amount,
            period: period,
            pricePerUnit: pricePerUnit,
            active: true
        });
        orders.push(o);
        orderCount += 1;

        emit OrderPlaced(o.id, msg.sender, amount, period, pricePerUnit);
    }

    /**
     * @notice 买方吃单：支付 SCT（或稳定币），获得对应周期 CQT 配额
     *         Buyer takes an order: pays SCT (or stablecoin), receives CQT quota of the period
     * @dev 买方需先授权支付代币给市场（paymentToken.approve(market, cost)）
     *      Buyer must approve the payment token to the marketplace first
     * @param orderId 订单 ID / Order ID
     * @param amount 购买数量（不得超出剩余）/ Buy amount (cannot exceed remaining)
     */
    function buyOrder(uint256 orderId, uint256 amount)
        external
        whenNotPaused
        nonReentrant
    {
        require(orderId < orders.length, "CMP: Invalid order");
        Order storage o = orders[orderId];
        require(o.active, "CMP: Order not active");
        require(amount > 0, "CMP: Zero amount");
        require(amount <= o.remaining, "CMP: Exceeds remaining");
        require(o.seller != msg.sender, "CMP: Cannot buy own order");

        uint256 cost = amount * o.pricePerUnit;  // 边界检查：无溢出（amount、price 均受限）/ No overflow

        // --- 效果先行（CEI） / Effects before interactions ---
        o.remaining -= amount;
        if (o.remaining == 0) {
            o.active = false;
        }

        // 买方支付 → 卖方 / Buyer pays the seller
        require(paymentToken.transferFrom(msg.sender, o.seller, cost), "CMP: Payment failed");

        // 市场将托管的 CQT 配额交付买方（同周期）/ Deliver escrowed CQT quota to the buyer (same period)
        cqt.transferQuota(address(this), msg.sender, amount, o.period);

        emit CarbonTraded(o.id, o.seller, msg.sender, amount, cost, o.period);
    }

    /**
     * @notice 卖方撤单：返还托管的 CQT 配额
     *         Seller cancels: escrowed CQT quota is returned
     * @dev 仅卖方可取消；返还全部剩余配额
     *      Only the seller may cancel; all remaining quota is returned
     * @param orderId 订单 ID / Order ID
     */
    function cancelOrder(uint256 orderId)
        external
        whenNotPaused
        nonReentrant
    {
        require(orderId < orders.length, "CMP: Invalid order");
        Order storage o = orders[orderId];
        require(o.active, "CMP: Order not active");
        require(msg.sender == o.seller, "CMP: Only seller");

        uint256 refund = o.remaining;
        o.active = false;
        o.remaining = 0;

        cqt.transferQuota(address(this), msg.sender, refund, o.period);

        emit OrderCancelled(o.id, msg.sender, refund);
    }

    // ============ 仲裁 / Arbitration ============

    /**
     * @notice 挑战者（审计师）提交企业数据造假证据并冻结保证金
     *         Challenger (auditor) submits fraud evidence and posts a challenge bond
     * @dev 仅授权挑战者可调用；目标企业须持有 SCT 质押方可挑战
     *      Authorized challengers only; target must hold SCT stake to be challenged
     * @param enterprise 被挑战企业 / Target enterprise
     * @param evidenceHash 数据造假证据哈希（IPFS 等链下存证）/ Fraud evidence hash (off-chain notarization)
     */
    function challengeFraud(address enterprise, bytes32 evidenceHash)
        external
        whenNotPaused
        nonReentrant
    {
        require(challengers[msg.sender], "CMP: Not authorized challenger");
        require(enterprise != address(0), "CMP: Zero target");
        require(enterprise != msg.sender, "CMP: Cannot challenge self");
        require(evidenceHash != bytes32(0), "CMP: Empty evidence");
        require(sct.getStakeAmount(enterprise) > 0, "CMP: Target has no SCT stake");
        require(targetChallengeId[enterprise] == 0, "CMP: Challenge pending for target");

        // 冻结挑战保证金（从挑战者转入市场）/ Freeze the challenge bond (challenger → marketplace)
        require(paymentToken.transferFrom(msg.sender, address(this), challengeBond), "CMP: Bond payment failed");

        uint256 id = challengeCount;
        challenges.push(Challenge({
            id: id,
            target: enterprise,
            challenger: msg.sender,
            evidenceHash: evidenceHash,
            status: ChallengeStatus.Pending,
            createdAt: block.timestamp,
            resolvedAt: 0
        }));
        challengeCount += 1;
        targetChallengeId[enterprise] = id;

        emit ChallengeCreated(id, enterprise, msg.sender, evidenceHash);
    }

    /**
     * @notice 监管者裁决挑战：确认作弊则削减企业质押，否则驳回并没收挑战者保证金
     *         Regulator resolves a challenge: slash enterprise stake on fraud, else reject & forfeit the bond
     * @dev 确认作弊：调用 sct.slashTo 削减质押（SCT 内部按 slashReporterBps 奖励挑战者，其余销毁）
     *      On fraud: calls sct.slashTo to slash stake (SCT rewards the challenger per slashReporterBps, burns the rest)
     *      驳回：挑战者失去保证金，补偿被冤枉的企业 / On rejection: challenger loses the bond, compensating the target
     * @param challengeId 挑战 ID / Challenge ID
     * @param fraud 是否确认为作弊 / Whether fraud is confirmed
     */
    function resolveChallenge(uint256 challengeId, bool fraud)
        external
        onlyRegulator
        nonReentrant
    {
        require(challengeId < challenges.length, "CMP: Invalid challenge");
        Challenge storage c = challenges[challengeId];
        require(c.status == ChallengeStatus.Pending, "CMP: Challenge already resolved");

        c.status = fraud ? ChallengeStatus.Approved : ChallengeStatus.Rejected;
        c.resolvedAt = block.timestamp;
        targetChallengeId[c.target] = 0;

        if (fraud) {
            // 削减量取配置值与当前质押的较小值 / Slash = min(configured, current stake)
            uint256 stake = sct.getStakeAmount(c.target);
            uint256 slash = stake < slashAmount ? stake : slashAmount;

            if (slash > 0) {
                sct.slashTo(c.target, slash, c.challenger);
            }

            // 挑战成功：退还挑战者保证金 / Challenge succeeded: return the bond to the challenger
            require(paymentToken.transfer(c.challenger, challengeBond), "CMP: Bond return failed");

            emit ChallengeResolved(c.id, c.target, c.challenger, true, slash);
        } else {
            // 挑战失败：挑战者失去保证金，补偿被冤枉企业 / Rejected: forfeit bond to compensate the target
            require(paymentToken.transfer(c.target, challengeBond), "CMP: Bond compensation failed");

            emit ChallengeResolved(c.id, c.target, c.challenger, false, 0);
        }
    }

    // ============ 视图函数 / Views ============

    /**
     * @notice 获取指定订单（视图函数）/ Get an order by id (view function)
     * @param orderId 订单 ID / Order ID
     * @return 订单结构体 / Order struct
     */
    function getOrder(uint256 orderId) external view returns (Order memory) {
        require(orderId < orders.length, "CMP: Invalid order");
        return orders[orderId];
    }

    /**
     * @notice 列出全部订单（视图函数）/ List all orders (view function)
     * @dev 前端可按 active 字段过滤 / Frontend may filter by the active field
     * @return 全部订单数组 / Array of all orders
     */
    function listOrders() external view returns (Order[] memory) {
        return orders;
    }

    /**
     * @notice 获取订单总数 / Get the total number of orders
     * @return 订单总数 / Order count
     */
    function getOrderCount() external view returns (uint256) {
        return orderCount;
    }

    /**
     * @notice 获取指定挑战（视图函数）/ Get a challenge by id (view function)
     * @param challengeId 挑战 ID / Challenge ID
     * @return 挑战结构体 / Challenge struct
     */
    function getChallenge(uint256 challengeId) external view returns (Challenge memory) {
        require(challengeId < challenges.length, "CMP: Invalid challenge");
        return challenges[challengeId];
    }

    /**
     * @notice 获取挑战总数 / Get the total number of challenges
     * @return 挑战总数 / Challenge count
     */
    function getChallengeCount() external view returns (uint256) {
        return challengeCount;
    }

    /**
     * @notice 查询目标企业待处理挑战 ID（0 表示无）
     *         Get the pending challenge id of a target (0 = none)
     * @param enterprise 企业地址 / Enterprise address
     * @return 挑战 ID / Challenge ID
     */
    function getPendingChallenge(address enterprise) external view returns (uint256) {
        return targetChallengeId[enterprise];
    }
}

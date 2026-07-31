/**
 * SmartCity DApp — 双代币经济测试套件 (SCT / CQT / CarbonMarketplace)
 * Dual-Token Tokenomics Test Suite (SmartCityToken / CarbonQuotaToken / CarbonMarketplace)
 *
 * 测试框架 / Framework: Hardhat + Mocha + Chai + ethers v6
 * 运行 / Run:           npx hardhat test test/tokenomics.test.js
 *
 * 覆盖范围 / Coverage:
 *   SmartCityToken (SCT):    初始供应/元数据, 监管铸币权限, ERC20 转账/授权/代理转账,
 *                            质押与奖励, slashTo 削减(销毁+奖励报告者), pause/unpause
 *   CarbonQuotaToken (CQT):  配额分配(监管者), 排放核销, 超额限制, 周期独立,
 *                            配额转让 transferQuota / transferQuotaFrom(市场托管), 视图
 *   CarbonMarketplace (CMP): 挂单托管, 吃单支付, 撤单返还, 造假挑战, 裁决(作弊/驳回),
 *                            挑战者授权权限
 *   E2E:                     双代币完整业务闭环
 *
 * 接线方式 (与 scripts/deploy.js 一致) / Wiring (mirrors scripts/deploy.js):
 *   sct.setRegulator(regulator)
 *   sct.addSlasher(marketplace)
 *   cqt.setRegulator(regulator)
 *   cmp.addChallenger(regulator)
 */

const { expect } = require("chai");
const { ethers } = require("hardhat");

// 配额周期 (CQT 按周期管理) / Quota periods (CQT is period-based)
const PERIOD = 2026n;       // SCT/CQT 基础测试周期
const PERIOD2 = 2027n;      // 周期独立性测试
const PERIOD_M = 2028n;     // 市场撮合用独立周期
const LOOP_PERIOD = 2029n;  // E2E 闭环用周期

// 证据哈希 (链下存证哈希占位) / Evidence hash (off-chain notarization placeholder)
const EVIDENCE = ethers.keccak256(ethers.toUtf8Bytes("fraud-evidence"));

describe("SmartCity DApp — 双代币经济 (Dual-Token Tokenomics)", function () {
  let owner, regulator, entA, entB, challenger, challenger2, other;
  let sct, cqt, cmp;
  let sctAddr, cqtAddr, cmpAddr;

  before(async function () {
    [owner, entA, entB, challenger, challenger2, other] = await ethers.getSigners();
    regulator = owner; // 部署者兼任监管者 (同 deploy.js) / deployer doubles as regulator

    // ---- 部署 / Deploy ----
    const SCT = await ethers.getContractFactory("SmartCityToken");
    sct = await SCT.deploy();
    await sct.waitForDeployment();
    sctAddr = await sct.getAddress();

    const CQT = await ethers.getContractFactory("CarbonQuotaToken");
    cqt = await CQT.deploy();
    await cqt.waitForDeployment();
    cqtAddr = await cqt.getAddress();

    const CMP = await ethers.getContractFactory("CarbonMarketplace");
    cmp = await CMP.deploy(sctAddr, cqtAddr, regulator.address);
    await cmp.waitForDeployment();
    cmpAddr = await cmp.getAddress();

    // ---- 接线 / Wiring (mirrors scripts/deploy.js) ----
    await (await sct.setRegulator(regulator.address)).wait();
    await (await sct.addSlasher(cmpAddr)).wait();
    await (await cqt.setRegulator(regulator.address)).wait();
    await (await cmp.addChallenger(regulator.address)).wait();
  });

  // ============================================================
  //  SmartCityToken (SCT) — 治理 / 质押 / 削减
  // ============================================================
  describe("SmartCityToken (SCT)", function () {
    it("[SCT-01] 初始供应 0，名称/符号/精度正确", async function () {
      expect(await sct.totalSupply()).to.equal(0n);
      expect(await sct.balanceOf(entA.address)).to.equal(0n);
      expect(await sct.name()).to.equal("SmartCity Token");
      expect(await sct.symbol()).to.equal("SCT");
      expect(await sct.decimals()).to.equal(18);
    });

    it("[SCT-02] 仅 owner 可 setRegulator；新监管者可铸币，旧监管者失去权限", async function () {
      // 非 owner 设置监管者 → 拒绝
      await expect(
        sct.connect(other).setRegulator(entB.address)
      ).to.be.revertedWith("SCT: Only owner");

      // owner 更新监管者为 entA
      await expect(sct.setRegulator(entA.address))
        .to.emit(sct, "RegulatorUpdated")
        .withArgs(regulator.address, entA.address);
      expect(await sct.regulator()).to.equal(entA.address);

      // entA 作为新监管者可以铸币
      await expect(sct.connect(entA).mint(entB.address, ethers.parseEther("1000")))
        .to.emit(sct, "Minted").withArgs(entB.address, ethers.parseEther("1000"))
        .and.to.emit(sct, "Transfer").withArgs(ethers.ZeroAddress, entB.address, ethers.parseEther("1000"));
      expect(await sct.balanceOf(entB.address)).to.equal(ethers.parseEther("1000"));

      // 旧监管者（owner）已失去铸币权限
      await expect(
        sct.mint(entB.address, ethers.parseEther("1"))
      ).to.be.revertedWith("SCT: Only regulator");

      // 恢复监管者为 owner（保证后续用例与 E2E 可用）
      await (await sct.setRegulator(regulator.address)).wait();
      expect(await sct.regulator()).to.equal(regulator.address);
    });

    it("[SCT-03] 非监管者铸币被拒绝", async function () {
      await expect(
        sct.connect(entA).mint(entB.address, ethers.parseEther("10"))
      ).to.be.revertedWith("SCT: Only regulator");
    });

    it("[SCT-04] transfer 转账成功并触发事件", async function () {
      await expect(sct.connect(entB).transfer(entA.address, ethers.parseEther("500")))
        .to.emit(sct, "Transfer")
        .withArgs(entB.address, entA.address, ethers.parseEther("500"));
      expect(await sct.balanceOf(entB.address)).to.equal(ethers.parseEther("500"));
      expect(await sct.balanceOf(entA.address)).to.equal(ethers.parseEther("500"));
    });

    it("[SCT-05] approve / transferFrom 代理转账", async function () {
      await expect(sct.connect(entB).approve(entA.address, ethers.parseEther("300")))
        .to.emit(sct, "Approval")
        .withArgs(entB.address, entA.address, ethers.parseEther("300"));
      expect(await sct.allowance(entB.address, entA.address)).to.equal(ethers.parseEther("300"));

      // 授权额度不足 → 拒绝
      await expect(
        sct.connect(entA).transferFrom(entB.address, entA.address, ethers.parseEther("301"))
      ).to.be.revertedWith("SCT: Allowance exceeded");

      await expect(sct.connect(entA).transferFrom(entB.address, entA.address, ethers.parseEther("300")))
        .to.emit(sct, "Transfer")
        .withArgs(entB.address, entA.address, ethers.parseEther("300"));
      expect(await sct.allowance(entB.address, entA.address)).to.equal(0n);
      expect(await sct.balanceOf(entB.address)).to.equal(ethers.parseEther("200"));
      expect(await sct.balanceOf(entA.address)).to.equal(ethers.parseEther("800"));

      // 未授权代理转账 → 拒绝
      await expect(
        sct.connect(other).transferFrom(entA.address, entB.address, ethers.parseEther("10"))
      ).to.be.revertedWith("SCT: Allowance exceeded");
    });

    it("[SCT-06] 质押 / 奖励累积 / 领取 / 解质押", async function () {
      // 补充 entA 流动性
      await (await sct.mint(entA.address, ethers.parseEther("5000"))).wait();
      expect(await sct.balanceOf(entA.address)).to.equal(ethers.parseEther("5800"));

      // 质押 2000 SCT
      await expect(sct.connect(entA).stake(ethers.parseEther("2000")))
        .to.emit(sct, "Staked").withArgs(entA.address, ethers.parseEther("2000"))
        .and.to.emit(sct, "Transfer").withArgs(entA.address, sctAddr, ethers.parseEther("2000"));
      expect(await sct.getStakeAmount(entA.address)).to.equal(ethers.parseEther("2000"));
      expect(await sct.totalStaked()).to.equal(ethers.parseEther("2000"));
      expect(await sct.getContractBalance()).to.equal(ethers.parseEther("2000"));

      // 开启每秒奖励速率 1 SCT/s
      await (await sct.setRewardRate(ethers.parseEther("1"))).wait();

      // 推进 100 秒产生可领取奖励
      await ethers.provider.send("evm_increaseTime", [100]);
      await ethers.provider.send("evm_mine", []);

      const pending = await sct.pendingReward(entA.address);
      expect(pending).to.be.gt(0n);

      // 单独领取奖励
      const balBeforeClaim = await sct.balanceOf(entA.address);
      await (await sct.connect(entA).claimRewards()).wait();
      const claimed = (await sct.balanceOf(entA.address)) - balBeforeClaim;
      expect(claimed).to.be.gt(0n);
      expect(await sct.pendingReward(entA.address)).to.equal(0n);

      // 解质押 500：返还本金 + 结算新增奖励
      const balBeforeUnstake = await sct.balanceOf(entA.address);
      await expect(sct.connect(entA).unstake(ethers.parseEther("500")))
        .to.emit(sct, "Unstaked").withArgs(entA.address, ethers.parseEther("500"));
      expect(await sct.getStakeAmount(entA.address)).to.equal(ethers.parseEther("1500"));
      expect(await sct.totalStaked()).to.equal(ethers.parseEther("1500"));
      const gained = (await sct.balanceOf(entA.address)) - balBeforeUnstake;
      expect(gained).to.be.gt(ethers.parseEther("500")); // 本金 + 奖励
    });

    it("[SCT-07] slashTo 仅授权方可调用；削减部分销毁、部分奖励报告者", async function () {
      const totalSupplyBefore = await sct.totalSupply();

      // 非授权账户 → 拒绝
      await expect(
        sct.connect(other).slashTo(entA.address, ethers.parseEther("100"), challenger.address)
      ).to.be.revertedWith("SCT: Not authorized to slash");

      // 授权方（owner；市场合约 slasher 路径由 CMP-16 验证）削减 1000 SCT
      // reporterReward = 50% = 500，其余 500 销毁（totalSupply 减少）
      await expect(sct.slashTo(entA.address, ethers.parseEther("1000"), challenger.address))
        .to.emit(sct, "Slashed").withArgs(
          entA.address,
          ethers.parseEther("1000"),
          challenger.address,
          ethers.parseEther("500"),
          ethers.parseEther("500")
        );

      expect(await sct.totalSupply()).to.equal(totalSupplyBefore - ethers.parseEther("500"));
      expect(await sct.balanceOf(challenger.address)).to.equal(ethers.parseEther("500"));
      expect(await sct.getStakeAmount(entA.address)).to.equal(ethers.parseEther("500"));
      expect(await sct.totalStaked()).to.equal(ethers.parseEther("500"));
    });

    it("[SCT-08] pause / unpause 暂停全部经济操作", async function () {
      await expect(sct.pause()).to.emit(sct, "Paused").withArgs(owner.address);
      expect(await sct.paused()).to.equal(true);

      await expect(sct.mint(entB.address, ethers.parseEther("1"))).to.be.revertedWith("SCT: Paused");
      await expect(sct.connect(entA).transfer(entB.address, ethers.parseEther("1"))).to.be.revertedWith("SCT: Paused");
      await expect(sct.connect(entA).stake(ethers.parseEther("1"))).to.be.revertedWith("SCT: Paused");
      await expect(sct.connect(entA).unstake(ethers.parseEther("1"))).to.be.revertedWith("SCT: Paused");

      await expect(sct.unpause()).to.emit(sct, "Unpaused").withArgs(owner.address);
      expect(await sct.paused()).to.equal(false);

      // 恢复后正常
      await sct.connect(entA).transfer(entB.address, ethers.parseEther("1"));
      expect(await sct.balanceOf(entB.address)).to.be.gt(ethers.parseEther("200"));
    });
  });

  // ============================================================
  //  CarbonQuotaToken (CQT) — 周期配额
  // ============================================================
  describe("CarbonQuotaToken (CQT)", function () {
    before(async function () {
      await (await cqt.allocate(entA.address, PERIOD, 10000n)).wait();
    });

    it("[CQT-01] 仅监管者可分配配额", async function () {
      expect(await cqt.getRemainingQuota(entA.address, PERIOD)).to.equal(10000n);
      expect(await cqt.balanceOf(entA.address)).to.equal(10000n);
      expect(await cqt.totalSupply()).to.equal(10000n);
      expect(await cqt.name()).to.equal("CarbonQuota");
      expect(await cqt.symbol()).to.equal("CQT");
      expect(await cqt.decimals()).to.equal(0);

      await expect(
        cqt.connect(entB).allocate(entA.address, PERIOD, 100n)
      ).to.be.revertedWith("CQT: Only regulator");
    });

    it("[CQT-02] 核销减少剩余配额", async function () {
      await expect(cqt.connect(entA).consume(entA.address, PERIOD, 4000n))
        .to.emit(cqt, "QuotaConsumed").withArgs(entA.address, PERIOD, 4000n);
      expect(await cqt.getRemainingQuota(entA.address, PERIOD)).to.equal(6000n);
      expect(await cqt.getConsumed(entA.address, PERIOD)).to.equal(4000n);
      expect(await cqt.balanceOf(entA.address)).to.equal(6000n);
    });

    it("[CQT-03] 不能超额核销；非授权不可核销", async function () {
      await expect(
        cqt.connect(entA).consume(entA.address, PERIOD, 6001n)
      ).to.be.revertedWith("CQT: Insufficient quota");
      await expect(
        cqt.connect(entA).consume(entA.address, PERIOD, 100000n)
      ).to.be.revertedWith("CQT: Insufficient quota");
      await expect(
        cqt.connect(entB).consume(entA.address, PERIOD, 1n)
      ).to.be.revertedWith("CQT: Not authorized");
    });

    it("[CQT-04] 不同周期配额相互独立", async function () {
      await (await cqt.allocate(entA.address, PERIOD2, 5000n)).wait();
      expect(await cqt.getRemainingQuota(entA.address, PERIOD2)).to.equal(5000n);
      // 核销 2027 周期不影响 2026 周期
      await (await cqt.connect(entA).consume(entA.address, PERIOD2, 2000n)).wait();
      expect(await cqt.getRemainingQuota(entA.address, PERIOD2)).to.equal(3000n);
      expect(await cqt.getConsumed(entA.address, PERIOD2)).to.equal(2000n);
      expect(await cqt.getRemainingQuota(entA.address, PERIOD)).to.equal(6000n);
    });

    it("[CQT-05] transferQuota 转让自身同周期配额", async function () {
      await expect(cqt.connect(entA).transferQuota(entA.address, entB.address, 1000n, PERIOD))
        .to.emit(cqt, "QuotaTransferred").withArgs(entA.address, entB.address, 1000n, PERIOD);
      expect(await cqt.getRemainingQuota(entA.address, PERIOD)).to.equal(5000n);
      expect(await cqt.getRemainingQuota(entB.address, PERIOD)).to.equal(1000n);

      // 只能转让自身配额
      await expect(
        cqt.connect(entB).transferQuota(entA.address, entB.address, 100n, PERIOD)
      ).to.be.revertedWith("CQT: Only transfer own quota");
    });

    it("[CQT-06] transferQuotaFrom 周期授权托管（市场 escrow）", async function () {
      // entA 通过周期授权重载授权 entB 代转 500
      // （合约含两个 approve 重载，需用完整签名消歧义）
      await expect(cqt.connect(entA)["approve(address,uint256,uint256)"](entB.address, PERIOD, 500n))
        .to.emit(cqt, "PeriodApproval").withArgs(entA.address, entB.address, PERIOD, 500n);

      await expect(cqt.connect(entB).transferQuotaFrom(entA.address, entB.address, 500n, PERIOD))
        .to.emit(cqt, "QuotaTransferred").withArgs(entA.address, entB.address, 500n, PERIOD);
      expect(await cqt.getRemainingQuota(entA.address, PERIOD)).to.equal(4500n);
      expect(await cqt.getRemainingQuota(entB.address, PERIOD)).to.equal(1500n);
      expect(await cqt.periodAllowance(entA.address, entB.address, PERIOD)).to.equal(0n);

      // 无周期授权 → 拒绝
      await expect(
        cqt.connect(entB).transferQuotaFrom(entA.address, entB.address, 100n, PERIOD)
      ).to.be.revertedWith("CQT: Period allowance exceeded");
    });

    it("[CQT-07] getRemainingQuota / getConsumed 视图", async function () {
      expect(await cqt.getRemainingQuota(entA.address, PERIOD)).to.equal(4500n);
      expect(await cqt.getConsumed(entA.address, PERIOD)).to.equal(4000n);
      expect(await cqt.getRemainingQuota(entA.address, PERIOD2)).to.equal(3000n);
      expect(await cqt.getConsumed(entA.address, PERIOD2)).to.equal(2000n);
      // 聚合余额 = 各周期剩余配额之和
      expect(await cqt.quotaBalanceOf(entA.address)).to.equal(7500n);
    });
  });

  // ============================================================
  //  CarbonMarketplace (CMP) — 撮合 + 仲裁
  // ============================================================
  describe("CarbonMarketplace (CMP)", function () {
    before(async function () {
      // 铸币 SCT 与分配 CQT
      await (await sct.mint(entA.address, ethers.parseEther("10000"))).wait();
      await (await sct.mint(entB.address, ethers.parseEther("10000"))).wait();
      await (await sct.mint(challenger.address, ethers.parseEther("5000"))).wait();
      await (await sct.mint(other.address, ethers.parseEther("10000"))).wait();
      await (await sct.connect(entA).stake(ethers.parseEther("8000"))).wait();
      await (await sct.connect(other).stake(ethers.parseEther("5000"))).wait();
      await (await cqt.allocate(entA.address, PERIOD_M, 10000n)).wait();

      // 仲裁参数（与 demo_business_loop.js 一致）：保证金 1000 SCT，削减量 2000 SCT
      await (await cmp.setChallengeBond(ethers.parseEther("1000"))).wait();
      await (await cmp.setSlashAmount(ethers.parseEther("2000"))).wait();
      expect(await cmp.challengeBond()).to.equal(ethers.parseEther("1000"));
      expect(await cmp.slashAmount()).to.equal(ethers.parseEther("2000"));

      // 授权审计挑战者
      await (await cmp.addChallenger(challenger.address)).wait();
      expect(await cmp.challengers(challenger.address)).to.equal(true);
    });

    it("[CMP-01] placeSellOrder 托管 CQT 挂单", async function () {
      // 卖方周期授权市场托管 2000 CQT（用完整签名消歧义）
      await (await cqt.connect(entA)["approve(address,uint256,uint256)"](cmpAddr, PERIOD_M, 2000n)).wait();
      await expect(cmp.connect(entA).placeSellOrder(2000n, PERIOD_M, ethers.parseEther("1")))
        .to.emit(cmp, "OrderPlaced").withArgs(0n, entA.address, 2000n, PERIOD_M, ethers.parseEther("1"));

      const o = await cmp.getOrder(0n);
      expect(Number(o.id)).to.equal(0);
      expect(o.seller).to.equal(entA.address);
      expect(o.amount).to.equal(2000n);
      expect(o.remaining).to.equal(2000n);
      expect(Number(o.period)).to.equal(Number(PERIOD_M));
      expect(o.pricePerUnit).to.equal(ethers.parseEther("1"));
      expect(o.active).to.equal(true);
      expect(await cmp.getOrderCount()).to.equal(1n);

      // 配额已托管锁定到市场
      expect(await cqt.getRemainingQuota(entA.address, PERIOD_M)).to.equal(8000n);
      expect(await cqt.getRemainingQuota(cmpAddr, PERIOD_M)).to.equal(2000n);
    });

    it("[CMP-02] 无周期授权挂单被拒绝", async function () {
      await expect(
        cmp.connect(entA).placeSellOrder(100n, PERIOD_M, ethers.parseEther("1"))
      ).to.be.revertedWith("CQT: Period allowance exceeded");
    });

    it("[CMP-03] buyOrder 支付 SCT 并获得 CQT", async function () {
      const cost = ethers.parseEther("1000"); // 1000 CQT × 1 SCT
      await (await sct.connect(entB).approve(cmpAddr, cost)).wait();

      const sellerBalBefore = await sct.balanceOf(entA.address);
      await expect(cmp.connect(entB).buyOrder(0n, 1000n))
        .to.emit(cmp, "CarbonTraded").withArgs(0n, entA.address, entB.address, 1000n, cost, PERIOD_M);

      // 卖方收到 SCT，买方获得同周期 CQT
      expect(await sct.balanceOf(entA.address)).to.equal(sellerBalBefore + cost);
      expect(await cqt.getRemainingQuota(entB.address, PERIOD_M)).to.equal(1000n);
      expect(await cqt.getRemainingQuota(cmpAddr, PERIOD_M)).to.equal(1000n);
      const o = await cmp.getOrder(0n);
      expect(o.remaining).to.equal(1000n);
    });

    it("[CMP-04] 买方未授权支付时吃单失败", async function () {
      // SCT.transferFrom 内部 require 校验授权额度并直接 revert
      await expect(
        cmp.connect(entB).buyOrder(0n, 500n)
      ).to.be.revertedWith("SCT: Allowance exceeded");
    });

    it("[CMP-05] 吃单超过剩余量被拒绝", async function () {
      await expect(
        cmp.connect(entB).buyOrder(0n, 1001n)
      ).to.be.revertedWith("CMP: Exceeds remaining");
    });

    it("[CMP-06] 不能购买自己的订单", async function () {
      await expect(
        cmp.connect(entA).buyOrder(0n, 100n)
      ).to.be.revertedWith("CMP: Cannot buy own order");
    });

    it("[CMP-07] 非卖方撤单被拒绝（订单仍有效）", async function () {
      // 先于卖方撤单测试执行：此时订单 0 仍有效，先触发 Only seller 检查
      await expect(
        cmp.connect(entB).cancelOrder(0n)
      ).to.be.revertedWith("CMP: Only seller");
    });

    it("[CMP-08] 卖方撤单返还剩余 CQT", async function () {
      const quotaBefore = await cqt.getRemainingQuota(entA.address, PERIOD_M);
      await expect(cmp.connect(entA).cancelOrder(0n))
        .to.emit(cmp, "OrderCancelled").withArgs(0n, entA.address, 1000n);
      expect(await cqt.getRemainingQuota(entA.address, PERIOD_M)).to.equal(quotaBefore + 1000n);
      expect(await cqt.getRemainingQuota(cmpAddr, PERIOD_M)).to.equal(0n);
      const o = await cmp.getOrder(0n);
      expect(o.active).to.equal(false);
      expect(o.remaining).to.equal(0n);
    });

    it("[CMP-09] 撤单已失效订单被拒绝", async function () {
      await expect(
        cmp.connect(entA).cancelOrder(0n)
      ).to.be.revertedWith("CMP: Order not active");
    });

    it("[CMP-10] 授权挑战者提交证据并冻结保证金", async function () {
      // 挑战者授权市场划扣 1000 SCT 保证金
      await (await sct.connect(challenger).approve(cmpAddr, ethers.parseEther("1000"))).wait();
      const chBalBefore = await sct.balanceOf(challenger.address);

      await expect(cmp.connect(challenger).challengeFraud(entA.address, EVIDENCE))
        .to.emit(cmp, "ChallengeCreated").withArgs(0n, entA.address, challenger.address, EVIDENCE);

      const c = await cmp.getChallenge(0n);
      expect(Number(c.id)).to.equal(0);
      expect(c.target).to.equal(entA.address);
      expect(c.challenger).to.equal(challenger.address);
      expect(c.evidenceHash).to.equal(EVIDENCE);
      expect(Number(c.status)).to.equal(0); // Pending
      expect(await cmp.getChallengeCount()).to.equal(1n);

      // 保证金被冻结（转入市场）
      expect(await sct.balanceOf(challenger.address)).to.equal(chBalBefore - ethers.parseEther("1000"));
      expect(await sct.balanceOf(cmpAddr)).to.equal(ethers.parseEther("1000"));
    });

    it("[CMP-11] 非授权挑战者不能发起挑战", async function () {
      await expect(
        cmp.connect(other).challengeFraud(entA.address, EVIDENCE)
      ).to.be.revertedWith("CMP: Not authorized challenger");
    });

    it("[CMP-12] 目标无质押时不能挑战", async function () {
      await expect(
        cmp.connect(challenger).challengeFraud(entB.address, EVIDENCE)
      ).to.be.revertedWith("CMP: Target has no SCT stake");
    });

    it("[CMP-13] 不能挑战自己", async function () {
      await expect(
        cmp.connect(challenger).challengeFraud(challenger.address, EVIDENCE)
      ).to.be.revertedWith("CMP: Cannot challenge self");
    });

    it("[CMP-14] 同一目标存在待处理挑战时不能重复挑战", async function () {
      // CMP-10 的挑战 id=0 时 targetChallengeId 恰好为 0（合约边界）；
      // 再发起一次使待处理挑战 id 非 0，从而触发防重入检查
      await (await sct.connect(challenger).approve(cmpAddr, ethers.parseEther("1000"))).wait();
      const challengeId = await cmp.getChallengeCount(); // 1
      await (await cmp.connect(challenger).challengeFraud(entA.address, EVIDENCE)).wait();
      expect(await cmp.getChallengeCount()).to.equal(challengeId + 1n);

      // 待处理挑战已存在 → 拒绝重复挑战
      await expect(
        cmp.connect(challenger).challengeFraud(entA.address, EVIDENCE)
      ).to.be.revertedWith("CMP: Challenge pending for target");

      // 清理：裁决为作弊（削减质押、退还保证金）
      const stakeBefore = await sct.getStakeAmount(entA.address);
      await (await cmp.resolveChallenge(challengeId, true)).wait();
      expect(await sct.getStakeAmount(entA.address)).to.equal(stakeBefore - ethers.parseEther("2000"));
      expect(Number((await cmp.getChallenge(challengeId)).status)).to.equal(1); // Approved
    });

    it("[CMP-15] 仅监管者可裁决挑战", async function () {
      await expect(
        cmp.connect(other).resolveChallenge(0n, true)
      ).to.be.revertedWith("CMP: Only regulator");
    });

    it("[CMP-16] 裁决作弊：削减企业质押并奖励挑战者", async function () {
      const stakeBefore = await sct.getStakeAmount(entA.address);
      const chBalBefore = await sct.balanceOf(challenger.address);
      const totalSupplyBefore = await sct.totalSupply();

      // slashAmount = 2000 SCT；报告者奖励 50% = 1000，其余 1000 销毁；
      // 另退还挑战者保证金 1000 SCT
      await expect(cmp.resolveChallenge(0n, true))
        .to.emit(cmp, "ChallengeResolved").withArgs(0n, entA.address, challenger.address, true, ethers.parseEther("2000"));

      expect(await sct.getStakeAmount(entA.address)).to.equal(stakeBefore - ethers.parseEther("2000"));
      expect(await sct.balanceOf(challenger.address)).to.equal(
        chBalBefore + ethers.parseEther("1000") + ethers.parseEther("1000")
      );
      expect(await sct.totalSupply()).to.equal(totalSupplyBefore - ethers.parseEther("1000"));
      expect(await sct.balanceOf(cmpAddr)).to.equal(0n); // 保证金已退还
      const c = await cmp.getChallenge(0n);
      expect(Number(c.status)).to.equal(1); // Approved
    });

    it("[CMP-17] 裁决非作弊：挑战者失去保证金补偿企业", async function () {
      // 对独立企业 other 发起挑战（other 已质押 5000 SCT）
      await (await sct.connect(challenger).approve(cmpAddr, ethers.parseEther("1000"))).wait();
      const challengeId = await cmp.getChallengeCount(); // 2
      const chBalBeforeChallenge = await sct.balanceOf(challenger.address);
      const targetBalBefore = await sct.balanceOf(other.address);
      await (await cmp.connect(challenger).challengeFraud(other.address, EVIDENCE)).wait();

      // 保证金在发起挑战时被冻结（转入市场）
      expect(await sct.balanceOf(challenger.address)).to.equal(chBalBeforeChallenge - ethers.parseEther("1000"));
      expect(await sct.balanceOf(cmpAddr)).to.equal(ethers.parseEther("1000"));

      await expect(cmp.resolveChallenge(challengeId, false))
        .to.emit(cmp, "ChallengeResolved").withArgs(challengeId, other.address, challenger.address, false, 0n);

      // 保证金从市场补偿被冤枉企业（挑战者余额不再变化）
      expect(await sct.balanceOf(other.address)).to.equal(targetBalBefore + ethers.parseEther("1000"));
      expect(await sct.balanceOf(cmpAddr)).to.equal(0n);
      const c = await cmp.getChallenge(challengeId);
      expect(Number(c.status)).to.equal(2); // Rejected
    });

    it("[CMP-18] 仅监管者（或 owner）可授权挑战者", async function () {
      await expect(
        cmp.connect(other).addChallenger(entB.address)
      ).to.be.revertedWith("CMP: Not authorized");

      // 监管者授权新挑战者成功
      await expect(cmp.connect(regulator).addChallenger(challenger2.address))
        .to.emit(cmp, "ChallengerAdded").withArgs(challenger2.address);
      expect(await cmp.challengers(challenger2.address)).to.equal(true);
    });
  });

  // ============================================================
  //  E2E — 双代币业务闭环
  // ============================================================
  describe("E2E — 双代币业务闭环 (SCT → stake → CQT → trade → arbitrate)", function () {
    let seller, buyer;

    before(async function () {
      seller = entA; // 配额盈余企业（卖方/被挑战方）
      buyer = entB;  // 排放超标企业（买方）
    });

    it("[E2E-01] 完整业务闭环", async function () {
      // --- 1. 铸币 SCT + 质押合规抵押 ---
      await (await sct.mint(seller.address, ethers.parseEther("10000"))).wait();
      await (await sct.mint(buyer.address, ethers.parseEther("10000"))).wait();
      const stakeBeforeLoop = await sct.getStakeAmount(seller.address);
      await (await sct.connect(seller).stake(ethers.parseEther("8000"))).wait();
      expect(await sct.getStakeAmount(seller.address)).to.equal(stakeBeforeLoop + ethers.parseEther("8000"));

      // --- 2. 监管者分配年度 CQT 配额 ---
      await (await cqt.allocate(seller.address, LOOP_PERIOD, 10000n)).wait();
      expect(await cqt.getRemainingQuota(seller.address, LOOP_PERIOD)).to.equal(10000n);

      // --- 3. 企业上报排放并核销 ---
      await (await cqt.connect(seller).consume(seller.address, LOOP_PERIOD, 7000n)).wait();
      expect(await cqt.getRemainingQuota(seller.address, LOOP_PERIOD)).to.equal(3000n);
      expect(await cqt.getConsumed(seller.address, LOOP_PERIOD)).to.equal(7000n);

      // --- 4. 挂单出售剩余配额（市场托管）---
      await (await cqt.connect(seller)["approve(address,uint256,uint256)"](cmpAddr, LOOP_PERIOD, 2000n)).wait();
      const orderId = await cmp.getOrderCount(); // 动态获取订单 ID
      await (await cmp.connect(seller).placeSellOrder(2000n, LOOP_PERIOD, ethers.parseEther("1"))).wait();
      expect(await cqt.getRemainingQuota(cmpAddr, LOOP_PERIOD)).to.equal(2000n);

      // --- 5. 买方吃单：支付 SCT 获得 CQT ---
      const cost = ethers.parseEther("2000");
      await (await sct.connect(buyer).approve(cmpAddr, cost)).wait();
      await (await cmp.connect(buyer).buyOrder(orderId, 2000n)).wait();
      expect(await cqt.getRemainingQuota(buyer.address, LOOP_PERIOD)).to.equal(2000n);
      expect(await cqt.getRemainingQuota(seller.address, LOOP_PERIOD)).to.equal(1000n);
      expect((await cmp.getOrder(orderId)).active).to.equal(false); // 订单已成交关闭

      // --- 6. 审计挑战者举报数据造假（冻结保证金）---
      await (await sct.connect(challenger).approve(cmpAddr, ethers.parseEther("1000"))).wait();
      const challengeId = await cmp.getChallengeCount(); // 动态获取挑战 ID
      await (await cmp.connect(challenger).challengeFraud(seller.address, EVIDENCE)).wait();

      // --- 7. 监管裁决：确认作弊 → 削减质押，奖励挑战者 ---
      const stakeBefore = await sct.getStakeAmount(seller.address);
      const chBalBefore = await sct.balanceOf(challenger.address);
      await (await cmp.resolveChallenge(challengeId, true)).wait();

      // 削减 min(质押, 2000)；挑战者得 1000 报告奖励 + 1000 保证金退还
      expect(await sct.getStakeAmount(seller.address)).to.equal(stakeBefore - ethers.parseEther("2000"));
      expect(await sct.balanceOf(challenger.address)).to.equal(
        chBalBefore + ethers.parseEther("1000") + ethers.parseEther("1000")
      );
      expect(Number((await cmp.getChallenge(challengeId)).status)).to.equal(1); // Approved

      // --- 闭环最终状态核验 ---
      expect(await cmp.getOrderCount()).to.equal(orderId + 1n);
      expect(await cmp.getChallengeCount()).to.equal(challengeId + 1n);
    });
  });
});

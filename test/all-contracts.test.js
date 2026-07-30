/**
 * SmartCity DApp — 智能合约完整测试套件
 * 测试框架: Hardhat + Mocha + Chai + ethers.js
 *
 * 运行: npx hardhat test test/all-contracts.test.js --network localhost
 *
 * 涵盖内容:
 *   CarbonCreditManager: 铸造、转账、授权/代理转账、销毁、交易、费用、质押、暂停、访问控制
 *   DataCirculationRegistry: 注册、验证、撤销、更新、访问控制、完整性验证
 *   AuditCompliance: 提交、审批、拒绝、批量操作、审计师授权
 */

const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("SmartCity DApp — 全部合约测试", function () {
  let owner, addr1, addr2, auditor, other;
  let cc, dc, ac;

  before(async function () {
    [owner, addr1, addr2, auditor, other] = await ethers.getSigners();

    // 部署合约
    const CC = await ethers.getContractFactory("CarbonCreditManager");
    cc = await CC.deploy();
    await cc.waitForDeployment();

    const DC = await ethers.getContractFactory("DataCirculationRegistry");
    dc = await DC.deploy();
    await dc.waitForDeployment();

    const AC = await ethers.getContractFactory("AuditCompliance");
    ac = await AC.deploy();
    await ac.waitForDeployment();

    // 授权 auditor 为审计师
    await ac.authorizeAuditor(auditor.address);
  });

  // ============================================================
  //  CarbonCreditManager — 碳信用代币
  // ============================================================
  describe("CarbonCreditManager — 碳信用代币", function () {

    // --- 基本属性 ---
    it("[CC-01] 初始总供应为 0", async function () {
      expect(await cc.totalSupply()).to.equal(0);
    });

    it("[CC-02] 初始余额为 0", async function () {
      expect(await cc.balanceOf(addr1.address)).to.equal(0);
    });

    it("[CC-03] 代币名称和符号正确", async function () {
      expect(await cc.name()).to.equal("CarbonCredit");
      expect(await cc.symbol()).to.equal("CC");
    });

    it("[CC-04] treasury 初始为 owner", async function () {
      expect(await cc.treasury()).to.equal(owner.address);
    });

    // --- 铸造 / Minting ---
    it("[CC-05] Owner 可以发行 CC", async function () {
      await cc.issueCredit(addr1.address, 1000, "Test mint");
      expect(await cc.balanceOf(addr1.address)).to.equal(1000);
      expect(await cc.totalSupply()).to.equal(1000);
    });

    it("[CC-06] 发行事件正确触发", async function () {
      await expect(
        cc.issueCredit(addr2.address, 500, "Bonus")
      ).to.emit(cc, "CreditIssued").withArgs(addr2.address, 500, "Bonus");
    });

    it("[CC-07] 非 Owner 不能发行 CC", async function () {
      await expect(
        cc.connect(addr1).issueCredit(addr2.address, 500, "Hack")
      ).to.be.revertedWith("CarbonCredit: Only owner");
    });

    it("[CC-08] 零地址发行应被拒绝", async function () {
      await expect(
        cc.issueCredit(ethers.ZeroAddress, 100, "Zero")
      ).to.be.revertedWith("CarbonCredit: Zero address");
    });

    it("[CC-09] 零数量发行应被拒绝", async function () {
      await expect(
        cc.issueCredit(addr1.address, 0, "Zero amount")
      ).to.be.revertedWith("CarbonCredit: Zero amount");
    });

    // --- 转账 / Transfer ---
    it("[CC-10] CC 转账成功（含手续费）", async function () {
      // addr1 有 1000 CC，转 200 给 addr2
      // 费用 = 200 * 50 / 10000 = 1 CC
      const bal1Before = await cc.balanceOf(addr1.address);
      const bal2Before = await cc.balanceOf(addr2.address);
      const treasuryBefore = await cc.balanceOf(owner.address);

      await cc.connect(addr1).transfer(addr2.address, 200);

      const fee = 1n; // 200 * 50 / 10000 = 1
      const net = 199n;

      expect(await cc.balanceOf(addr1.address)).to.equal(bal1Before - 200n);
      expect(await cc.balanceOf(addr2.address)).to.equal(bal2Before + net);
      expect(await cc.balanceOf(owner.address)).to.equal(treasuryBefore + fee);
    });

    it("[CC-11] 余额不足转账失败", async function () {
      await expect(
        cc.connect(addr1).transfer(addr2.address, 999999)
      ).to.be.revertedWith("CarbonCredit: Insufficient balance");
    });

    it("[CC-12] 零地址转账被拒绝", async function () {
      await expect(
        cc.connect(addr1).transfer(ethers.ZeroAddress, 10)
      ).to.be.revertedWith("CarbonCredit: Zero address");
    });

    it("[CC-13] 零数量转账被拒绝", async function () {
      await expect(
        cc.connect(addr1).transfer(addr2.address, 0)
      ).to.be.revertedWith("CarbonCredit: Zero amount");
    });

    // --- 授权与代理转账 / Approve & TransferFrom ---
    it("[CC-14] approve 授权成功", async function () {
      await cc.connect(addr1).approve(auditor.address, 100);
      expect(await cc.allowance(addr1.address, auditor.address)).to.equal(100);
    });

    it("[CC-15] transferFrom 代理转账成功（含手续费）", async function () {
      const addr1Bal = await cc.balanceOf(addr1.address);
      const otherBalBefore = await cc.balanceOf(other.address);
      const treasuryBefore = await cc.balanceOf(owner.address);

      await cc.connect(auditor).transferFrom(addr1.address, other.address, 50);

      const fee = 0n; // 50 * 50 / 10000 = 0 (整数截断)
      const net = 50n;

      expect(await cc.balanceOf(addr1.address)).to.equal(addr1Bal - 50n);
      expect(await cc.balanceOf(other.address)).to.equal(otherBalBefore + net);
      if (fee > 0n) {
        expect(await cc.balanceOf(owner.address)).to.equal(treasuryBefore + fee);
      }
    });

    it("[CC-16] 超过授权额度的 transferFrom 被拒绝", async function () {
      await expect(
        cc.connect(auditor).transferFrom(addr1.address, other.address, 999)
      ).to.be.revertedWith("CarbonCredit: Allowance exceeded");
    });

    // --- 销毁 / Retire ---
    it("[CC-17] CC 销毁 (retire) 减少余额和总供应", async function () {
      const balBefore = await cc.balanceOf(addr1.address);
      const supplyBefore = await cc.totalSupply();

      await cc.connect(addr1).retire(50, "Offset test");

      expect(await cc.balanceOf(addr1.address)).to.equal(balBefore - 50n);
      expect(await cc.totalSupply()).to.equal(supplyBefore - 50n);
    });

    it("[CC-18] 销毁事件正确触发", async function () {
      await expect(
        cc.connect(addr1).retire(30, "Event test")
      ).to.emit(cc, "CreditRetired").withArgs(addr1.address, 30, "Event test");
    });

    it("[CC-19] 零数量销毁被拒绝", async function () {
      await expect(
        cc.connect(addr1).retire(0, "Zero")
      ).to.be.revertedWith("CarbonCredit: Zero amount");
    });

    it("[CC-20] totalRetired 累加正确", async function () {
      expect(await cc.totalRetired()).to.equal(80); // 50 + 30 from above
    });

    // --- 交易 / Trade ---
    it("[CC-21] tradeCredit 交易成功（含手续费）", async function () {
      const sellerBalBefore = await cc.balanceOf(addr1.address);
      const buyerBalBefore = await cc.balanceOf(auditor.address);
      const treasuryBefore = await cc.balanceOf(owner.address);

      await cc.connect(auditor).tradeCredit(addr1.address, 100);

      const fee = 0n; // 100 * 50 / 10000 = 0
      const net = 100n;

      expect(await cc.balanceOf(addr1.address)).to.equal(sellerBalBefore - 100n);
      expect(await cc.balanceOf(auditor.address)).to.equal(buyerBalBefore + net);
      if (fee > 0n) {
        expect(await cc.balanceOf(owner.address)).to.equal(treasuryBefore + fee);
      }
    });

    it("[CC-22] 与自身交易被拒绝", async function () {
      await expect(
        cc.connect(addr1).tradeCredit(addr1.address, 10)
      ).to.be.revertedWith("CarbonCredit: Cannot trade with self");
    });

    it("[CC-23] 卖方余额不足交易被拒绝", async function () {
      await expect(
        cc.connect(auditor).tradeCredit(addr1.address, 999999)
      ).to.be.revertedWith("CarbonCredit: Seller insufficient balance");
    });

    // --- 费用管理 / Fee Management ---
    it("[CC-24] 更新 treasury 地址", async function () {
      await cc.updateTreasury(addr2.address);
      expect(await cc.treasury()).to.equal(addr2.address);
      // 恢复
      await cc.updateTreasury(owner.address);
      expect(await cc.treasury()).to.equal(owner.address);
    });

    it("[CC-25] 零地址 treasury 更新被拒绝", async function () {
      await expect(
        cc.updateTreasury(ethers.ZeroAddress)
      ).to.be.revertedWith("CarbonCredit: Zero address");
    });

    it("[CC-26] 更新手续费率", async function () {
      await cc.updateFeeRate(100); // 1%
      expect(await cc.feeRate()).to.equal(100);
      await cc.updateFeeRate(50); // 恢复 0.5%
    });

    it("[CC-27] 手续费率超过 10% 被拒绝", async function () {
      await expect(
        cc.updateFeeRate(1001)
      ).to.be.revertedWith("CarbonCredit: Fee rate too high (max 10%)");
    });

    // --- 质押 / Staking ---
    it("[CC-28] 质押 CC 成功", async function () {
      // 给 addr1 铸币用于质押
      await cc.issueCredit(addr1.address, 1000, "For staking");
      const balBefore = await cc.balanceOf(addr1.address);

      await cc.connect(addr1).stake(500);

      expect(await cc.balanceOf(addr1.address)).to.equal(balBefore - 500n);
      expect(await cc.totalStaked()).to.equal(500);
    });

    it("[CC-29] 质押事件正确触发", async function () {
      await expect(
        cc.connect(addr1).stake(200)
      ).to.emit(cc, "Staked").withArgs(addr1.address, 200);
    });

    it("[CC-30] 零数量质押被拒绝", async function () {
      await expect(
        cc.connect(addr1).stake(0)
      ).to.be.revertedWith("CarbonCredit: Zero amount");
    });

    it("[CC-31] 余额不足质押被拒绝", async function () {
      await expect(
        cc.connect(other).stake(100)
      ).to.be.revertedWith("CarbonCredit: Insufficient balance");
    });

    it("[CC-32] calculateReward 视图函数可调用", async function () {
      const reward = await cc.calculateReward(addr1.address);
      expect(reward).to.be.a("bigint");
    });

    it("[CC-33] 解质押成功并领取奖励", async function () {
      const stakedBefore = await cc.totalStaked();
      const balBefore = await cc.balanceOf(addr1.address);

      await cc.connect(addr1).unstake(300);

      expect(await cc.totalStaked()).to.equal(stakedBefore - 300n);
      expect(await cc.balanceOf(addr1.address)).to.be.at.least(balBefore + 300n); // 本金 + 奖励
    });

    it("[CC-34] 超过质押量的解质押被拒绝", async function () {
      await expect(
        cc.connect(addr1).unstake(999999)
      ).to.be.revertedWith("CarbonCredit: Insufficient staked amount");
    });

    it("[CC-35] 零数量解质押被拒绝", async function () {
      await expect(
        cc.connect(addr1).unstake(0)
      ).to.be.revertedWith("CarbonCredit: Zero amount");
    });

    it("[CC-36] getStakerCount 返回正确", async function () {
      const count = await cc.getStakerCount();
      expect(count).to.be.at.least(1);
    });

    it("[CC-37] 更新奖励率（仅 owner）", async function () {
      await cc.updateRewardRate(20);
      expect(await cc.rewardRate()).to.equal(20);
      await cc.updateRewardRate(10); // 恢复
    });

    // --- 暂停 / Pause ---
    it("[CC-38] owner 可以暂停合约", async function () {
      await cc.pause();
      expect(await cc.paused()).to.equal(true);
    });

    it("[CC-39] 暂停后关键操作被阻止", async function () {
      await expect(
        cc.issueCredit(addr1.address, 100, "Paused")
      ).to.be.revertedWith("CarbonCredit: Paused");
      await expect(
        cc.connect(addr1).transfer(addr2.address, 10)
      ).to.be.revertedWith("CarbonCredit: Paused");
      await expect(
        cc.connect(addr1).stake(100)
      ).to.be.revertedWith("CarbonCredit: Paused");
    });

    it("[CC-40] owner 可以恢复合约", async function () {
      await cc.unpause();
      expect(await cc.paused()).to.equal(false);
    });

    it("[CC-41] 非 owner 不能暂停", async function () {
      await expect(
        cc.connect(addr1).pause()
      ).to.be.revertedWith("CarbonCredit: Only owner");
    });
  });

  // ============================================================
  //  DataCirculationRegistry — 数据流通注册
  // ============================================================
  describe("DataCirculationRegistry — 数据流通注册", function () {
    const testCid = "ipfs://QmTest123";
    const testHash = ethers.keccak256(ethers.toUtf8Bytes("test data 123"));
    const testType = "carbon";
    const testDesc = "2026Q3 北京碳排放";
    const rawData = "test data 123";

    it("[DC-01] 初始记录数为 0", async function () {
      expect(await dc.recordCount()).to.equal(0);
    });

    // --- 注册 / Register ---
    it("[DC-02] 成功注册数据", async function () {
      await dc.connect(addr1).registerData(testCid, testHash, testType, testDesc);
      expect(await dc.recordCount()).to.equal(1);
    });

    it("[DC-03] 零哈希注册被拒绝", async function () {
      await expect(
        dc.connect(addr1).registerData(testCid, ethers.ZeroHash, testType, testDesc)
      ).to.be.revertedWith("DataRegistry: Zero hash");
    });

    it("[DC-04] 重复哈希注册被拒绝", async function () {
      await expect(
        dc.connect(addr2).registerData(testCid, testHash, testType, testDesc)
      ).to.be.revertedWith("DataRegistry: Data already registered");
    });

    it("[DC-05] 空 CID 注册被拒绝", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("empty_cid"));
      await expect(
        dc.connect(addr1).registerData("", h, testType, testDesc)
      ).to.be.revertedWith("DataRegistry: Empty IPFS CID");
    });

    // --- 验证 / Verify ---
    it("[DC-06] 验证已注册数据通过", async function () {
      const result = await dc.verifyData(testHash);
      expect(result[0]).to.equal(true);
      expect(result[1]).to.equal(testCid);
      expect(result[2]).to.equal(addr1.address);
      expect(result[3]).to.equal(testType);
    });

    it("[DC-07] 错误哈希验证失败", async function () {
      const wrongHash = ethers.keccak256(ethers.toUtf8Bytes("wrong data"));
      const result = await dc.verifyData(wrongHash);
      expect(result[0]).to.equal(false);
    });

    it("[DC-08] 篡改检测 — verifyDataIntegrity", async function () {
      // 原始数据匹配
      const match = await dc.verifyDataIntegrity(testHash, ethers.toUtf8Bytes(rawData));
      expect(match).to.equal(true);

      // 篡改数据不匹配
      const noMatch = await dc.verifyDataIntegrity(testHash, ethers.toUtf8Bytes("tampered data"));
      expect(noMatch).to.equal(false);
    });

    it("[DC-09] 不存在的记录 verifyDataIntegrity 被拒绝", async function () {
      const fakeHash = ethers.keccak256(ethers.toUtf8Bytes("nonexistent"));
      await expect(
        dc.verifyDataIntegrity(fakeHash, ethers.toUtf8Bytes("data"))
      ).to.be.revertedWith("DataRegistry: Record does not exist");
    });

    // --- 更新 / Update ---
    it("[DC-10] 更新数据 CID 成功", async function () {
      const newCid = "ipfs://QmUpdated456";
      await dc.connect(addr1).updateData(testHash, newCid);
      const record = await dc.getRecord(testHash);
      expect(record.ipfsCid).to.equal(newCid);
    });

    it("[DC-11] 非注册者更新被拒绝", async function () {
      await expect(
        dc.connect(addr2).updateData(testHash, "ipfs://QmHack")
      ).to.be.revertedWith("DataRegistry: Only registrar can update");
    });

    it("[DC-12] 空 CID 更新被拒绝", async function () {
      await expect(
        dc.connect(addr1).updateData(testHash, "")
      ).to.be.revertedWith("DataRegistry: Empty IPFS CID");
    });

    // --- 撤销 / Revoke ---
    it("[DC-13] 撤销数据成功", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("to_revoke"));
      await dc.connect(addr1).registerData("ipfs://QmRevoke", h, "test", "To revoke");

      await dc.connect(addr1).revokeData(h);
      const record = await dc.getRecord(h);
      expect(record.exists).to.equal(false);
      // 撤销后 recordCount 减少
    });

    it("[DC-14] 非注册者撤销被拒绝", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("to_revoke2"));
      await dc.connect(addr1).registerData("ipfs://QmRevoke2", h, "test", "To revoke2");
      await expect(
        dc.connect(addr2).revokeData(h)
      ).to.be.revertedWith("DataRegistry: Only registrar can revoke");
    });

    it("[DC-15] 已撤销数据再次撤销被拒绝", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("double_revoke"));
      await dc.connect(addr1).registerData("ipfs://QmDouble", h, "test", "Double");
      await dc.connect(addr1).revokeData(h);
      await expect(
        dc.connect(addr1).revokeData(h)
      ).to.be.revertedWith("DataRegistry: Record does not exist");
    });

    // --- 访问控制 / Access Control ---
    it("[DC-16] grantAccess 授权成功", async function () {
      await dc.connect(addr1).grantAccess(testHash, addr2.address);
      expect(await dc.hasAccess(testHash, addr2.address)).to.equal(true);
    });

    it("[DC-17] 非注册者 grantAccess 被拒绝", async function () {
      await expect(
        dc.connect(addr2).grantAccess(testHash, other.address)
      ).to.be.revertedWith("DataRegistry: Only registrar can grant");
    });

    it("[DC-18] revokeAccess 撤销权限成功", async function () {
      await dc.connect(addr1).revokeAccess(testHash, addr2.address);
      expect(await dc.hasAccess(testHash, addr2.address)).to.equal(false);
    });

    it("[DC-19] 零地址 grantAccess 被拒绝", async function () {
      await expect(
        dc.connect(addr1).grantAccess(testHash, ethers.ZeroAddress)
      ).to.be.revertedWith("DataRegistry: Zero address");
    });

    // --- 查询 / Query ---
    it("[DC-20] getDataByRegistrar 返回所有数据", async function () {
      const dataList = await dc.getDataByRegistrar(addr1.address);
      expect(dataList.length).to.be.at.least(2);
      // 验证 testHash 在其中
      const hashes = dataList.map(h => h.toLowerCase());
      expect(hashes).to.include(testHash.toLowerCase());
    });

    it("[DC-21] getRegistrarDataCount 返回正确数量", async function () {
      const count = await dc.getRegistrarDataCount(addr1.address);
      expect(count).to.be.at.least(2);
    });

    it("[DC-22] 批量注册多条数据", async function () {
      const initCount = await dc.recordCount();
      for (let i = 0; i < 3; i++) {
        const h = ethers.keccak256(ethers.toUtf8Bytes(`batch_data_${i}`));
        await dc.connect(addr2).registerData(`ipfs://QmBatch${i}`, h, "env", `Batch ${i}`);
      }
      expect(await dc.recordCount()).to.equal(initCount + 3n);
    });

    // --- 暂停 / Pause ---
    it("[DC-23] owner 可以暂停合约", async function () {
      await dc.pause();
      expect(await dc.paused()).to.equal(true);
    });

    it("[DC-24] 暂停后注册被阻止", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("pause_test"));
      await expect(
        dc.registerData("ipfs://QmPause", h, "test", "Paused test")
      ).to.be.revertedWith("DataRegistry: Paused");
    });

    it("[DC-25] owner 可以恢复合约", async function () {
      await dc.unpause();
      expect(await dc.paused()).to.equal(false);
    });
  });

  // ============================================================
  //  AuditCompliance — 审计合规
  // ============================================================
  describe("AuditCompliance — 审计合规", function () {
    const orgName = "东方化工厂";
    const period = "2026Q3";
    const reportHash = ethers.keccak256(ethers.toUtf8Bytes("emission report data"));
    const ipfsCid = "ipfs://QmReport123";

    // --- 报告提交 / Submit ---
    it("[AC-01] 成功提交审计报告", async function () {
      const tx = await ac.connect(addr1).submitReport(orgName, period, reportHash, ipfsCid);
      const receipt = await tx.wait();
      const event = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const reportId = event?.args?.[0];
      expect(reportId).to.be.a("bigint");
      expect(reportId).to.equal(1n);
    });

    it("[AC-02] 提交空 orgName 被拒绝", async function () {
      await expect(
        ac.connect(addr1).submitReport("", period, reportHash, ipfsCid)
      ).to.be.revertedWith("AuditCompliance: Empty orgName");
    });

    it("[AC-03] 提交空 period 被拒绝", async function () {
      await expect(
        ac.connect(addr1).submitReport(orgName, "", reportHash, ipfsCid)
      ).to.be.revertedWith("AuditCompliance: Empty period");
    });

    it("[AC-04] 提交零哈希被拒绝", async function () {
      await expect(
        ac.connect(addr1).submitReport(orgName, period, ethers.ZeroHash, ipfsCid)
      ).to.be.revertedWith("AuditCompliance: Zero hash");
    });

    it("[AC-05] 初始状态为 Pending (0)", async function () {
      const status = await ac.getReportStatus(1);
      expect(status[0]).to.equal(0);
      expect(status[1]).to.equal(addr1.address);
      expect(status[2]).to.equal(orgName);
    });

    // --- 审批 / Approve ---
    it("[AC-06] 批准报告 — 状态变为 Approved", async function () {
      await ac.connect(owner).approveReport(1);
      const status = await ac.getReportStatus(1);
      expect(status[0]).to.equal(1);
    });

    it("[AC-07] 已批准报告不能重复批准", async function () {
      await expect(
        ac.connect(owner).approveReport(1)
      ).to.be.revertedWith("AuditCompliance: Already resolved");
    });

    // --- 拒绝 / Reject ---
    it("[AC-08] 驳回报告 — 状态变为 Rejected", async function () {
      const tx2 = await ac.connect(addr2).submitReport(
        "测试企业", "2026Q2",
        ethers.keccak256(ethers.toUtf8Bytes("bad report")),
        "ipfs://QmBad"
      );
      const receipt2 = await tx2.wait();
      const event2 = receipt2.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid2 = event2?.args?.[0] ?? 1n;

      await ac.connect(owner).rejectReport(rid2, "数据不完整");
      const status = await ac.getReportStatus(rid2);
      expect(status[0]).to.equal(2);
    });

    it("[AC-09] 拒绝原因必须非空", async function () {
      const tx3 = await ac.connect(addr1).submitReport(
        "测试企业B", "2026Q1",
        ethers.keccak256(ethers.toUtf8Bytes("another")),
        "ipfs://QmAnother"
      );
      const receipt3 = await tx3.wait();
      const event3 = receipt3.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid3 = event3?.args?.[0];

      await expect(
        ac.connect(owner).rejectReport(rid3, "")
      ).to.be.revertedWith("AuditCompliance: Empty reason");
    });

    it("[AC-10] 已拒绝报告不能重复拒绝", async function () {
      // 第 2 份报告已被拒绝
      await expect(
        ac.connect(owner).rejectReport(2, "再次拒绝")
      ).to.be.revertedWith("AuditCompliance: Already resolved");
    });

    // --- 权限 / Authorization ---
    it("[AC-11] 非审计师不能审批", async function () {
      const tx = await ac.connect(addr1).submitReport(
        "野鸡企业", "2026Q1",
        ethers.keccak256(ethers.toUtf8Bytes("fake")),
        "ipfs://QmFake"
      );
      const receipt = await tx.wait();
      const evt = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid = evt?.args?.[0];

      await expect(
        ac.connect(addr1).approveReport(rid)
      ).to.be.revertedWith("AuditCompliance: Not authorized auditor");
    });

    it("[AC-12] 授权审计师可以审批", async function () {
      const tx = await ac.connect(addr1).submitReport(
        "授权测试企业", "2026Q4",
        ethers.keccak256(ethers.toUtf8Bytes("auth test")),
        "ipfs://QmAuth"
      );
      const receipt = await tx.wait();
      const evt = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid = evt?.args?.[0];

      await ac.connect(auditor).approveReport(rid);
      const status = await ac.getReportStatus(rid);
      expect(status[0]).to.equal(1);
    });

    it("[AC-13] owner 不可撤销自身审计师权限", async function () {
      await expect(
        ac.revokeAuditor(owner.address)
      ).to.be.revertedWith("AuditCompliance: Cannot revoke owner");
    });

    it("[AC-14] 撤销审计师权限", async function () {
      // 先授权一个临时审计师
      await ac.authorizeAuditor(other.address);
      expect(await ac.auditors(other.address)).to.equal(true);

      await ac.revokeAuditor(other.address);
      expect(await ac.auditors(other.address)).to.equal(false);
    });

    // --- 批量操作 / Batch ---
    it("[AC-15] batchApproveReports 批量审批成功", async function () {
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const tx = await ac.connect(addr1).submitReport(
          `批量企业${i}`, "2026Q3",
          ethers.keccak256(ethers.toUtf8Bytes(`batch_${i}`)),
          `ipfs://QmBatch${i}`
        );
        const receipt = await tx.wait();
        const evt = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
        ids.push(evt?.args?.[0]);
      }

      await ac.connect(owner).batchApproveReports(ids);

      for (const id of ids) {
        const status = await ac.getReportStatus(id);
        expect(status[0]).to.equal(1); // Approved
      }
    });

    it("[AC-16] batchApproveReports 空数组被拒绝", async function () {
      await expect(
        ac.connect(owner).batchApproveReports([])
      ).to.be.revertedWith("AuditCompliance: Empty array");
    });

    it("[AC-17] batchApproveReports 超 100 条被拒绝", async function () {
      const ids = new Array(101).fill(0).map((_, i) => i + 1);
      await expect(
        ac.connect(owner).batchApproveReports(ids)
      ).to.be.revertedWith("AuditCompliance: Batch too large (max 100)");
    });

    // --- 查询 / Query ---
    it("[AC-18] getReportCount 返回正确数量", async function () {
      const count = await ac.getReportCount();
      // 本测试中已提交多个报告
      expect(count).to.be.at.least(8);
    });

    it("[AC-19] getReportsByStatus 按 Pending 筛选", async function () {
      // 提交一个 Pending 报告
      const tx = await ac.connect(addr1).submitReport(
        "筛选测试", "2026Q3",
        ethers.keccak256(ethers.toUtf8Bytes("filter_test")),
        "ipfs://QmFilter"
      );
      const receipt = await tx.wait();
      const evt = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid = evt?.args?.[0];

      const pendingReports = await ac.getReportsByStatus(0); // Pending
      expect(pendingReports.map(r => r.toString())).to.include(rid.toString());
    });

    it("[AC-20] getReportsByStatus 按 Approved 筛选", async function () {
      const approvedReports = await ac.getReportsByStatus(1);
      expect(approvedReports.length).to.be.at.least(4);
    });

    it("[AC-21] getReportsByStatus 按 Rejected 筛选", async function () {
      const rejectedReports = await ac.getReportsByStatus(2);
      expect(rejectedReports.length).to.be.at.least(1);
    });

    // --- 暂停 / Pause ---
    it("[AC-22] owner 可以暂停合约", async function () {
      await ac.pause();
      expect(await ac.paused()).to.equal(true);
    });

    it("[AC-23] 暂停后提交报告被阻止", async function () {
      await expect(
        ac.connect(addr1).submitReport("PausedOrg", "2026Q3", reportHash, ipfsCid)
      ).to.be.revertedWith("AuditCompliance: Paused");
    });

    it("[AC-24] owner 可以恢复合约", async function () {
      await ac.unpause();
      expect(await ac.paused()).to.equal(false);
    });
  });

  // ============================================================
  //  集成测试 — 端到端业务流程
  // ============================================================
  describe("集成测试 — 端到端业务流程", function () {

    it("[E2E-01] 碳交易完整流程: 减排→审计→铸币→交易→注销", async function () {
      // 1. 提交审计报告
      const h = ethers.keccak256(ethers.toUtf8Bytes("减排15000吨"));
      const tx = await ac.connect(addr1).submitReport("新能源厂", "2026Q3", h, "ipfs://QmE2E1");
      const receipt = await tx.wait();
      const evt = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid = evt?.args?.[0];

      // 2. 审批通过
      await ac.connect(owner).approveReport(rid);

      // 3. 发行 CC
      await cc.issueCredit(addr1.address, 10000, "2026Q3 减排奖励");
      expect(await cc.balanceOf(addr1.address)).to.be.gt(0);

      // 4. 转让 CC 给买方（含手续费）
      const balBefore = await cc.balanceOf(addr2.address);
      await cc.connect(addr1).transfer(addr2.address, 5000);
      // fee = 5000 * 50 / 10000 = 25, net = 4975
      expect(await cc.balanceOf(addr2.address)).to.equal(balBefore + 4975n);

      // 5. 买方注销 CC
      await cc.connect(addr2).retire(3000, "抵消碳排放");
    });

    it("[E2E-02] 数据流通完整流程: 隐私处理→IPFS→上链→验证→篡改检测", async function () {
      // 1. 注册数据
      const rawData = "北京PM2.5=35μg/m3, 2026-07-29";
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes(rawData));
      const ipfsCid = `ipfs://Qm${Date.now().toString(16)}`;

      await dc.connect(addr1).registerData(ipfsCid, dataHash, "air_quality", "北京空气质量");

      // 2. 验证正确数据
      let v = await dc.verifyData(dataHash);
      expect(v[0]).to.equal(true);

      // 3. 完整性验证
      const integrityMatch = await dc.verifyDataIntegrity(dataHash, ethers.toUtf8Bytes(rawData));
      expect(integrityMatch).to.equal(true);

      // 4. 篡改检测
      const tampered = ethers.keccak256(ethers.toUtf8Bytes("北京PM2.5=999μg/m3"));
      v = await dc.verifyData(tampered);
      expect(v[0]).to.equal(false);

      // 5. 更新数据新版本
      const newData = "北京PM2.5=30μg/m3, 2026-07-30";
      const newHash = ethers.keccak256(ethers.toUtf8Bytes(newData));
      const newCid = `ipfs://QmNew${Date.now().toString(16)}`;
      await dc.connect(addr1).registerData(newCid, newHash, "air_quality", "北京空气质量 v2");

      const integrityNew = await dc.verifyDataIntegrity(newHash, ethers.toUtf8Bytes(newData));
      expect(integrityNew).to.equal(true);
    });

    it("[E2E-03] 质押 — 解质押完整流程", async function () {
      // 1. 发行 CC
      await cc.issueCredit(other.address, 2000, "Staking E2E");

      // 2. 质押
      await cc.connect(other).stake(1000);
      expect(await cc.totalStaked()).to.be.at.least(1000);

      // 3. 计算奖励
      const reward = await cc.calculateReward(other.address);
      expect(reward).to.be.a("bigint");

      // 4. 解质押
      await cc.connect(other).unstake(500);
      expect(await cc.balanceOf(other.address)).to.be.at.least(500);
    });

    it("[E2E-04] 审计合规完整流程: 提交→批量审批→查询状态", async function () {
      // 1. 批量提交报告
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const tx = await ac.connect(addr1).submitReport(
          `E2E企业${i}`, "2026Q3",
          ethers.keccak256(ethers.toUtf8Bytes(`e2e_data_${i}`)),
          `ipfs://QmE2EReport${i}`
        );
        const receipt = await tx.wait();
        const evt = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
        ids.push(evt?.args?.[0]);
      }

      // 2. 批量审批
      await ac.connect(owner).batchApproveReports(ids);

      // 3. 验证所有审批通过
      for (const id of ids) {
        const status = await ac.getReportStatus(id);
        expect(status[0]).to.equal(1);
      }

      // 4. 查询已批准报告列表
      const approved = await ac.getReportsByStatus(1);
      for (const id of ids) {
        expect(approved.map(r => r.toString())).to.include(id.toString());
      }
    });
  });
});

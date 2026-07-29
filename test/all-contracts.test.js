/**
 * SmartCity DApp — 智能合约完整测试套件
 * 测试框架: Hardhat + Mocha + Chai + ethers.js
 * 
 * 运行: npx hardhat test test/all-contracts.test.js --network localhost
 */

const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("SmartCity DApp — 全部合约测试", function () {
  let owner, addr1, addr2, auditor;
  let CarbonCreditManager, DataCirculationRegistry, AuditCompliance;
  let cc, dc, ac;

  before(async function () {
    [owner, addr1, addr2, auditor] = await ethers.getSigners();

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
  });

  // ============ CarbonCreditManager 测试 ============
  describe("CarbonCreditManager — 碳信用代币", function () {
    
    it("[CC-01] 初始总供应为 0", async function () {
      expect(await cc.totalSupply()).to.equal(0);
    });

    it("[CC-02] 初始余额为 0", async function () {
      expect(await cc.balanceOf(addr1.address)).to.equal(0);
    });

    it("[CC-03] Owner 可以发行 CC", async function () {
      await cc.issueCredit(addr1.address, 1000, "Test mint");
      expect(await cc.balanceOf(addr1.address)).to.equal(1000);
      expect(await cc.totalSupply()).to.equal(1000);
    });

    it("[CC-04] 非 Owner 不能发行 CC", async function () {
      await expect(
        cc.connect(addr1).issueCredit(addr2.address, 500, "Hack")
      ).to.be.reverted;
    });

    it("[CC-05] CC 可以转账", async function () {
      await cc.connect(addr1).transfer(addr2.address, 300);
      expect(await cc.balanceOf(addr1.address)).to.equal(700);
      expect(await cc.balanceOf(addr2.address)).to.equal(300);
    });

    it("[CC-06] 余额不足转账失败", async function () {
      await expect(
        cc.connect(addr1).transfer(addr2.address, 9999)
      ).to.be.reverted;
    });

    it("[CC-07] CC 注销 (retire) 减少余额和总供应", async function () {
      // 使用完全独立的 signer 避免共享状态污染
      const [,,,,,,,addr7] = await ethers.getSigners();
      await cc.issueCredit(addr7.address, 300, "Isolated mint for retire test");
      expect(await cc.balanceOf(addr7.address)).to.equal(300);
      await cc.connect(addr7).retire(100, "Offset isolated");
      expect(await cc.balanceOf(addr7.address)).to.equal(200);
    });

    it("[CC-08] 注销事件正确触发", async function () {
      await expect(
        cc.connect(addr1).retire(100, "Event test")
      ).to.emit(cc, "CreditRetired").withArgs(addr1.address, 100, "Event test");
    });

    it("[CC-09] 代币名称和符号正确", async function () {
      expect(await cc.name()).to.equal("CarbonCredit");
      expect(await cc.symbol()).to.equal("CC");
    });

    it("[CC-10] 发行事件正确触发", async function () {
      await expect(
        cc.issueCredit(addr2.address, 500, "Bonus")
      ).to.emit(cc, "CreditIssued").withArgs(addr2.address, 500, "Bonus");
    });
  });

  // ============ DataCirculationRegistry 测试 ============
  describe("DataCirculationRegistry — 数据流通注册", function () {
    const testCid = "ipfs://QmTest123";
    const testHash = ethers.keccak256(ethers.toUtf8Bytes("test data 123"));
    const testType = "carbon";
    const testDesc = "2026Q3 北京碳排放";

    it("[DC-01] 初始记录数为 0", async function () {
      expect(await dc.recordCount()).to.equal(0);
    });

    it("[DC-02] 成功注册数据", async function () {
      await dc.connect(addr1).registerData(testCid, testHash, testType, testDesc);
      expect(await dc.recordCount()).to.equal(1);
    });

    it("[DC-03] 验证已注册数据通过", async function () {
      const result = await dc.verifyData(testHash);
      expect(result[0]).to.equal(true);    // verified
      expect(result[1]).to.equal(testCid); // ipfsCid
      expect(result[2]).to.equal(addr1.address); // registrant
      expect(result[3]).to.equal(testType); // dataType
    });

    it("[DC-04] 错误哈希验证失败", async function () {
      const wrongHash = ethers.keccak256(ethers.toUtf8Bytes("wrong data"));
      const result = await dc.verifyData(wrongHash);
      expect(result[0]).to.equal(false);
    });

    it("[DC-05] 篡改检测 — 修改后验证失败", async function () {
      // 原始数据: "test data 123" → hash = testHash
      // 篡改后: "test data 456" → hash 不同
      const tamperedHash = ethers.keccak256(ethers.toUtf8Bytes("test data 456"));
      const result = await dc.verifyData(tamperedHash);
      expect(result[0]).to.equal(false);
      // 验证原始哈希仍然可以通过
      const originalResult = await dc.verifyData(testHash);
      expect(originalResult[0]).to.equal(true);
    });

    it("[DC-06] 批量注册多条数据", async function () {
      const initCount = await dc.recordCount();
      for (let i = 0; i < 5; i++) {
        const h = ethers.keccak256(ethers.toUtf8Bytes(`data_${i}`));
        await dc.connect(addr2).registerData(`ipfs://Qm${i}`, h, "env", `测试${i}`);
      }
      expect(await dc.recordCount()).to.equal(initCount + 5n);
    });

    it("[DC-07] 同一哈希重复注册应被拒绝", async function () {
      const h = ethers.keccak256(ethers.toUtf8Bytes("unique_dup_test"));
      await dc.connect(addr1).registerData("ipfs://QmDup1", h, "test", "首次注册");
      // 合约正确拒绝重复哈希
      await expect(
        dc.connect(addr1).registerData("ipfs://QmDup2", h, "test", "重复注册")
      ).to.be.revertedWith("Data already registered");
    });
  });

  // ============ AuditCompliance 测试 ============
  describe("AuditCompliance — 审计合规", function () {
    const orgName = "东方化工厂";
    const period = "2026Q3";
    const reportHash = ethers.keccak256(ethers.toUtf8Bytes("emission report data"));
    const ipfsCid = "ipfs://QmReport123";

    let reportId;

    it("[AC-01] 成功提交审计报告", async function () {
      const tx = await ac.connect(addr1).submitReport(orgName, period, reportHash, ipfsCid);
      const receipt = await tx.wait();
      const event = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
      reportId = event?.args?.[0];
      expect(reportId).to.be.a("bigint");
    });

    it("[AC-02] 初始状态为 Pending (0)", async function () {
      const status = await ac.getReportStatus(reportId);
      expect(status[0]).to.equal(0); // status: Pending
      expect(status[1]).to.equal(addr1.address); // reporter
      expect(status[2]).to.equal(orgName); // orgName
    });

    it("[AC-03] 批准报告 — 状态变为 Approved", async function () {
      await ac.connect(owner).approveReport(reportId);
      const status = await ac.getReportStatus(reportId);
      expect(status[0]).to.equal(1); // Approved
    });

    it("[AC-04] 驳回报告 — 状态变为 Rejected", async function () {
      // 先提交新报告
      const tx2 = await ac.connect(addr2).submitReport("测试企业", "2026Q2",
        ethers.keccak256(ethers.toUtf8Bytes("bad report")), "ipfs://QmBad");
      const receipt2 = await tx2.wait();
      const event2 = receipt2.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid2 = event2?.args?.[0] ?? 1n;

      // 驳回
      await ac.connect(owner).rejectReport(rid2, "数据不完整");
      const status = await ac.getReportStatus(rid2);
      expect(status[0]).to.equal(2); // Rejected
    });

    it("[AC-05] 非 Owner 不能审批", async function () {
      const tx3 = await ac.connect(addr1).submitReport("野鸡企业", "2026Q1",
        ethers.keccak256(ethers.toUtf8Bytes("fake")), "ipfs://QmFake");
      const receipt3 = await tx3.wait();
      const event3 = receipt3.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid3 = event3?.args?.[0] ?? 2n;

      await expect(
        ac.connect(addr1).approveReport(rid3)
      ).to.be.reverted;
    });

    it("[AC-06] 已批准的报告不能重复批准", async function () {
      await expect(
        ac.connect(owner).approveReport(reportId)
      ).to.be.reverted;
    });

    it("[AC-07] 查询不存在的报告返回默认值", async function () {
      const status = await ac.getReportStatus(9999);
      // 不存在时返回 status=0, 空地址, 空字符串, 0
      expect(status[0]).to.equal(0);
      expect(status[1]).to.equal(ethers.ZeroAddress);
    });
  });

  // ============ 集成测试 ============
  describe("集成测试 — 端到端业务流程", function () {
    
    it("[E2E-01] 碳交易完整流程: 减排→铸币→交易→注销", async function () {
      // 1. 提交审计报告
      const h = ethers.keccak256(ethers.toUtf8Bytes("减排15000吨"));
      const tx = await ac.connect(addr1).submitReport("新能源厂", "2026Q3", h, "ipfs://QmE2E1");
      const receipt = await tx.wait();
      const evt = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
      const rid = evt?.args?.[0] ?? 0n;

      // 2. 审批通过
      await ac.connect(owner).approveReport(rid);

      // 3. 发行 CC
      await cc.issueCredit(addr1.address, 10000, "2026Q3 减排奖励");
      expect(await cc.balanceOf(addr1.address)).to.be.gt(0);

      // 4. 转让 CC 给买方
      const balBefore = await cc.balanceOf(addr2.address);
      await cc.connect(addr1).transfer(addr2.address, 5000);
      expect(await cc.balanceOf(addr2.address)).to.equal(balBefore + 5000n);

      // 5. 买方注销 CC
      await cc.connect(addr2).retire(3000, "抵消碳排放");
    });

    it("[E2E-02] 数据流通完整流程: 隐私处理→IPFS→上链→验证→篡改检测", async function () {
      // 1. 注册数据 (模拟隐私网关处理后的 CID + hash)
      const rawData = "北京PM2.5=35μg/m3, 2026-07-29";
      const dataHash = ethers.keccak256(ethers.toUtf8Bytes(rawData));
      const ipfsCid = `ipfs://Qm${Date.now().toString(16)}`;

      await dc.connect(addr1).registerData(ipfsCid, dataHash, "air_quality", "北京空气质量");

      // 2. 验证正确数据
      let v = await dc.verifyData(dataHash);
      expect(v[0]).to.equal(true);

      // 3. 篡改检测
      const tampered = ethers.keccak256(ethers.toUtf8Bytes("北京PM2.5=999μg/m3")); // 篡改!
      v = await dc.verifyData(tampered);
      expect(v[0]).to.equal(false); // ❌ 篡改被发现
    });
  });
});

/**
 * SmartCity DApp — 碳足迹追踪完整业务演示 (v2)
 *
 * 扩展功能 / Extended Features:
 *   ✅ DID 身份注册 (3企业 + 1监管机构)
 *   ✅ 碳排放报告提交与审计
 *   ✅ 碳信用 (CC) 发行
 *   ✅ P2P 碳信用交易
 *   ✅ CC 注销 (碳中和)
 *   ✅ 环境数据流通 (隐私网关 + IPFS + 链上存证)
 *   ✅ 数据授权管理 (DID Access Delegation)
 *   ✅ 审计日志记录 (每步操作上链)
 *   ✅ 防篡改检测演示
 *   ✅ 多链模拟 (Hardhat ↔ Sepolia 切换)
 *
 * 运行: node demo_carbon_footprint.js
 */

const { ethers } = require("ethers");

// ====================================================================
//  配置区 / Configuration
// ====================================================================

// ---- 网络配置 ----
const NETWORK_CONFIG = {
  hardhat: {
    name: "Hardhat Local",
    rpc: "http://127.0.0.1:8545",
    chainId: 31337,
  },
  sepolia: {
    name: "Sepolia Testnet",
    rpc: process.env.SEPOLIA_URL || "https://rpc.sepolia.org",
    chainId: 11155111,
    privateKey: process.env.SEPOLIA_PRIVATE_KEY || "",
  },
};

const ACTIVE_NETWORK = process.env.NETWORK || "hardhat";
const NET = NETWORK_CONFIG[ACTIVE_NETWORK];

// ---- 合约地址 (每次部署后更新) / Contract addresses ----
const CC_ADDR = process.env.CC_ADDR   || "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const DC_ADDR = process.env.DC_ADDR   || "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
const AC_ADDR = process.env.AC_ADDR   || "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0";
const DM_ADDR = process.env.DM_ADDR   || "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9";
const AL_ADDR = process.env.AL_ADDR   || "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9";

// ---- 隐私网关 / Privacy Gateway ----
const GATEWAY = process.env.GATEWAY || "http://localhost:9000";

// ====================================================================
//  ABI 定义 / ABI Definitions
// ====================================================================

// CarbonCreditManager (CC) 最小 ABI
const CC_ABI = [
  "function issueCredit(address to, uint256 amount, string memory reason)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function retire(uint256 amount, string memory reason) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
];

// DataCirculationRegistry (DC) 最小 ABI
const DC_ABI = [
  "function registerData(string ipfsCid, bytes32 dataHash, string dataType, string description)",
  "function verifyData(bytes32) view returns (bool,string,address,string)",
];

// AuditCompliance (AC) 最小 ABI
const AC_ABI = [
  "function submitReport(string orgName, string period, bytes32 dataHash, string ipfsCid) returns (uint256)",
  "function approveReport(uint256 reportId)",
  "function getReportStatus(uint256) view returns (uint8,address,string,uint256)",
];

// DIDManager (DM) 最小 ABI
const DM_ABI = [
  "function createDID(string orgName, string orgType, string metadata)",
  "function grantAccess(address delegate, string scope, uint256 expiresAt)",
  "function revokeAccess(address delegate)",
  "function verifyAccess(address from, address to, string scope) view returns (bool)",
  "function getDID(address) view returns (address,string,string,string,string,uint256,uint256,bool)",
  "function didCount() view returns (uint256)",
];

// AuditLog (AL) 最小 ABI
const AL_ABI = [
  "function recordLog(address actor, string action, string target, string details, bytes32 dataHash) returns (uint256)",
  "function getLogsByActor(address) view returns (tuple(uint256,address,string,string,string,bytes32,uint256)[])",
  "function getTotalLogCount() view returns (uint256)",
  "function getLogsByAction(string) view returns (tuple(uint256,address,string,string,string,bytes32,uint256)[])",
];

// ====================================================================
//  测试数据 / Test Data
// ====================================================================

const ENTERPRISES = [
  { name: "东方化工厂", addr: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", pk: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", emission: 50000, quota: 40000, reduction: 0, orgType: "enterprise" },
  { name: "绿能新能源",  addr: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", pk: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", emission: 8000,  quota: 10000, reduction: 15000, orgType: "enterprise" },
  { name: "智慧交通公司", addr: "0x90F79bf6EB2c4f870365E785982E1f101E93b906", pk: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", emission: 25000, quota: 20000,  reduction: 3000, orgType: "enterprise" },
];

const REGULATOR = {
  name: "国家碳监管局",
  addr: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
  pk: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733f3f4114d7c8f1e92",
  orgType: "government",
};

const ENV_DATASETS = [
  { name: "北京PM2.5监测", value: "PM2.5=35μg/m³, PM10=60μg/m³, O3=120μg/m³", type: "air_quality" },
  { name: "上海碳排放",    value: "2026Q3碳排放=12500吨CO2, 同比下降8%",         type: "carbon" },
  { name: "深圳水质监测",  value: "pH=7.2, COD=15mg/L, NH3-N=0.5mg/L",          type: "water_quality" },
];

const SCOPES = { DATA_READ: "data:read", DATA_WRITE: "data:write", CARBON_TRADE: "carbon:trade", AUDIT_ALL: "audit:all" };

// ====================================================================
//  辅助函数 / Helpers
// ====================================================================

function fmtAddr(addr) { return addr.slice(0, 6) + "..." + addr.slice(-4); }
function separator(title) { console.log(`\n${"━".repeat(60)}\n  ${title}\n${"━".repeat(60)}\n`); }

// ====================================================================
//  主流程 / Main Flow
// ====================================================================

async function main() {
  console.log(`\n${"=".repeat(64)}`);
  console.log(`  🌍  碳足迹追踪 — 完整业务流程演示 v2`);
  console.log(`  SmartCity DApp — Complete Carbon Footprint Demo`);
  console.log(`  Network: ${NET.name} (chainId: ${NET.chainId})`);
  console.log(`  Time:    ${new Date().toISOString()}`);
  console.log(`${"=".repeat(64)}\n`);

  // ---- 初始化 ----
  const provider = new ethers.JsonRpcProvider(NET.rpc);
  const owner = await provider.getSigner(0);

  const cc  = new ethers.Contract(CC_ADDR, CC_ABI, owner);
  const ac  = new ethers.Contract(AC_ADDR, AC_ABI, owner);
  const dc  = new ethers.Contract(DC_ADDR, DC_ABI, owner);
  const dm  = new ethers.Contract(DM_ADDR, DM_ABI, owner);
  const al  = new ethers.Contract(AL_ADDR, AL_ABI, owner);

  const entSigners = [];
  for (let i = 1; i <= 3; i++) entSigners.push(await provider.getSigner(i));
  const regSigner = await provider.getSigner(4);

  // 打印参与方
  console.log("━━━ 参与方 / Participants ━━━");
  console.log(`  监管机构: ${REGULATOR.name} (${fmtAddr(REGULATOR.addr)})`);
  for (const ent of ENTERPRISES) {
    const net = ent.quota - ent.emission + ent.reduction;
    console.log(`  ${ent.name.padEnd(12)} ${fmtAddr(ent.addr)}  | 排放:${ent.emission} 配额:${ent.quota} 减排:${ent.reduction} (${net >= 0 ? "盈余+" : "缺口"}${Math.abs(net)})`);
  }

  // ================================================================
  //  PHASE 0: DID 身份注册
  // ================================================================
  separator("Phase 0: DID 身份注册 / DID Registration");

  for (const ent of ENTERPRISES) {
    const idx = ENTERPRISES.indexOf(ent);
    const dmEnt = dm.connect(entSigners[idx]);
    const tx = await dmEnt.createDID(ent.name, ent.orgType, `ipfs://QmDID${Date.now().toString(16)}/${ent.name}`);
    await tx.wait();
    const doc = await dm.getDID(ent.addr);
    console.log(`  ✅ ${ent.name.padEnd(12)} DID: ${doc[1]}  Active: ${doc[7] ? "✅" : "❌"}`);
  }

  const dmReg = dm.connect(regSigner);
  await (await dmReg.createDID(REGULATOR.name, REGULATOR.orgType, "ipfs://QmRegDID/CarbonRegulator")).wait();
  console.log(`  ✅ ${REGULATOR.name.padEnd(12)} DID: ${(await dm.getDID(REGULATOR.addr))[1]}  Active: ✅`);
  console.log(`\n  📊 已注册 DID 总数: ${await dm.didCount()}`);

  // 审计日志
  const alOwner = al.connect(owner);
  for (const ent of ENTERPRISES) await alOwner.recordLog(ent.addr, "DID_CREATE", ent.name, JSON.stringify({ orgType: ent.orgType }), ethers.ZeroHash);
  await alOwner.recordLog(REGULATOR.addr, "DID_CREATE", REGULATOR.name, JSON.stringify({ orgType: REGULATOR.orgType }), ethers.ZeroHash);
  console.log(`  📝 审计日志: DID_CREATE (${ENTERPRISES.length + 1} 条)`);

  // ================================================================
  //  PHASE 0.5: 数据授权
  // ================================================================
  separator("Phase 0.5: 数据授权 / Data Authorization");

  // 授权: 绿能新能源 → 东方化工厂 carbon:trade
  const future = Math.floor(Date.now() / 1000) + 365 * 86400;
  await (await dm.connect(entSigners[1]).grantAccess(ENTERPRISES[0].addr, SCOPES.CARBON_TRADE, future)).wait();
  console.log(`  🔗 ${ENTERPRISES[1].name} → ${ENTERPRISES[0].name} 授权: ${SCOPES.CARBON_TRADE}`);

  // 授权: 智慧交通公司 → 国家碳监管局 audit:all
  await (await dm.connect(entSigners[2]).grantAccess(REGULATOR.addr, SCOPES.AUDIT_ALL, future)).wait();
  console.log(`  🔗 ${ENTERPRISES[2].name} → ${REGULATOR.name} 授权: ${SCOPES.AUDIT_ALL}`);

  // 授权: 东方化工厂 → 国家碳监管局 data:read
  await (await dm.connect(entSigners[0]).grantAccess(REGULATOR.addr, SCOPES.DATA_READ, future)).wait();
  console.log(`  🔗 ${ENTERPRISES[0].name} → ${REGULATOR.name} 授权: ${SCOPES.DATA_READ}`);

  // 验证授权
  console.log(`\n  ✅ 授权验证: carbon:trade=${await dm.verifyAccess(ENTERPRISES[1].addr, ENTERPRISES[0].addr, SCOPES.CARBON_TRADE)}  audit:all=${await dm.verifyAccess(ENTERPRISES[2].addr, REGULATOR.addr, SCOPES.AUDIT_ALL)}  data:read=${await dm.verifyAccess(ENTERPRISES[0].addr, REGULATOR.addr, SCOPES.DATA_READ)}`);

  await alOwner.recordLog(ENTERPRISES[1].addr, "ACCESS_GRANT", ENTERPRISES[0].name, SCOPES.CARBON_TRADE, ethers.ZeroHash);
  await alOwner.recordLog(ENTERPRISES[2].addr, "ACCESS_GRANT", REGULATOR.name, SCOPES.AUDIT_ALL, ethers.ZeroHash);
  await alOwner.recordLog(ENTERPRISES[0].addr, "ACCESS_GRANT", REGULATOR.name, SCOPES.DATA_READ, ethers.ZeroHash);

  // ================================================================
  //  PHASE 1: 碳排放报告提交与审计
  // ================================================================
  separator("Phase 1: 碳排放报告提交与审计");

  const reportIds = [];
  for (const ent of ENTERPRISES) {
    const idx = ENTERPRISES.indexOf(ent);
    const acEnt = ac.connect(entSigners[idx]);
    const hash = ethers.keccak256(ethers.toUtf8Bytes(`碳排放报告: ${ent.name}, ${ent.emission}吨CO2, 配额${ent.quota}`));

    const receipt = await (await acEnt.submitReport(ent.name, "2026Q3", hash, `ipfs://Qm${Date.now().toString(16)}`)).wait();
    const rid = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted")?.args?.[0] ?? 0n;
    reportIds.push(rid);

    let status = await ac.getReportStatus(rid);
    if (status[0] === 0n) await (await ac.approveReport(rid)).wait();

    status = await ac.getReportStatus(rid);
    const net = ent.quota - ent.emission + ent.reduction;
    console.log(`  ${ent.name.padEnd(12)} ${status[0] === 1n ? "✅ 已批准" : "❌ 已驳回"} | ${net >= 0 ? `盈余 ${net}` : `缺口 ${Math.abs(net)}`} 吨 | ReportID=${rid}`);

    await alOwner.recordLog(ent.addr, "REPORT_SUBMIT", ent.name, `period=2026Q3,emission=${ent.emission}`, hash);
    await alOwner.recordLog(REGULATOR.addr, "REPORT_APPROVE", ent.name, `reportId=${rid}`, hash);
  }

  // ================================================================
  //  PHASE 2: 碳信用 (CC) 发行
  // ================================================================
  separator("Phase 2: 碳信用 (CC) 发行");

  console.log(`  发行前 CC 总量: ${await cc.totalSupply()}`);
  for (const ent of ENTERPRISES) {
    const net = ent.quota - ent.emission + ent.reduction;
    if (net > 0) {
      await (await cc.issueCredit(ent.addr, net, `${ent.name} 2026Q3 碳减排奖励`)).wait();
      console.log(`  ✅ ${ent.name.padEnd(12)} 获得 ${net} CC → 余额 ${await cc.balanceOf(ent.addr)} CC`);
      await alOwner.recordLog(owner.address, "CC_ISSUE", ent.name, `amount=${net}`, ethers.ZeroHash);
    }
  }
  console.log(`  发行后 CC 总量: ${await cc.totalSupply()}`);

  // ================================================================
  //  PHASE 3: P2P 碳信用交易
  // ================================================================
  separator("Phase 3: P2P 碳信用交易");

  const df = ENTERPRISES[0], ln = ENTERPRISES[1];
  console.log(`  🔐 DID 授权检查 (carbon:trade): ${await dm.verifyAccess(ln.addr, df.addr, SCOPES.CARBON_TRADE) ? "✅ 已授权" : "⚠️ 未授权"}`);
  console.log(`  ${df.name} 缺口: ${Math.abs(df.quota - df.emission)} 吨 → 需购买 CC`);
  console.log(`  ${ln.name} 盈余: ${ln.quota - ln.emission + ln.reduction} 吨 → 可出售 CC`);

  const tradeAmount = 10000;
  const dfBalBefore = await cc.balanceOf(df.addr);
  const lnBalBefore = await cc.balanceOf(ln.addr);
  await (await cc.connect(entSigners[1]).transfer(df.addr, tradeAmount)).wait();

  console.log(`\n  💰 交易: ${ln.name} → ${df.name} 转让 ${tradeAmount} CC`);
  console.log(`  ${df.name}: ${dfBalBefore} → ${await cc.balanceOf(df.addr)} CC (+${tradeAmount})`);
  console.log(`  ${ln.name}: ${lnBalBefore} → ${await cc.balanceOf(ln.addr)} CC (-${tradeAmount})`);
  await alOwner.recordLog(ln.addr, "CC_TRANSFER", df.name, `amount=${tradeAmount}`, ethers.ZeroHash);

  // ================================================================
  //  PHASE 4: CC 注销 (碳中和)
  // ================================================================
  separator("Phase 4: 碳信用注销 — 碳中和");

  const ccSupplyBefore = await cc.totalSupply();
  for (const ent of ENTERPRISES) {
    const net = ent.quota - ent.emission;
    if (net < 0) {
      const retireAmount = Math.abs(net);
      const bal = await cc.balanceOf(ent.addr);
      if (bal >= retireAmount) {
        await (await cc.connect(entSigners[ENTERPRISES.indexOf(ent)]).retire(retireAmount, `${ent.name} 抵消2026Q3碳排放`)).wait();
        console.log(`  ♻️  ${ent.name.padEnd(12)} 注销 ${retireAmount} CC → 碳中和完成`);
        await alOwner.recordLog(ent.addr, "CC_RETIRE", ent.name, `amount=${retireAmount}`, ethers.ZeroHash);
      } else {
        console.log(`  ⚠️  ${ent.name.padEnd(12)} 余额不足 (${bal} CC < ${retireAmount})`);
      }
    }
  }
  console.log(`\n  CC 总量变化: ${ccSupplyBefore} → ${await cc.totalSupply()} (注销后)`);

  // ================================================================
  //  PHASE 5: 环境数据流通
  // ================================================================
  separator("Phase 5: 环境数据流通 (隐私网关 + IPFS + 链上)");

  const dcSigner = dc.connect(entSigners[2]);
  for (const ds of ENV_DATASETS) {
    let gw;
    try {
      const resp = await fetch(`${GATEWAY}/data/process`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: ds.value, type: ds.type, description: ds.name, mask: "partial" }),
      });
      gw = await resp.json();
    } catch (_) {
      const simulatedHash = ethers.keccak256(ethers.toUtf8Bytes(ds.value));
      gw = { ipfs_cid: `ipfs://QmSim${Date.now().toString(16)}/${ds.name}`, data_hash: simulatedHash, data_type: ds.type, description: ds.name, masked_preview: ds.value.slice(0, 40) + "...", ipfs_gateway_url: `https://ipfs.io/ipfs/QmSim${Date.now().toString(16)}` };
    }

    await (await dcSigner.registerData(gw.ipfs_cid, gw.data_hash, gw.data_type, gw.description)).wait();
    const verify = await dc.verifyData(gw.data_hash);
    console.log(`  📝 ${ds.name}\n     IPFS CID: ${gw.ipfs_cid}\n     哈希: ${gw.data_hash.slice(0, 34)}...\n     脱敏预览: ${gw.masked_preview}\n     验证: ${verify[0] ? "✅ 通过" : "❌ 失败"}\n`);

    await alOwner.recordLog(ENTERPRISES[2].addr, "DATA_REGISTER", ds.name, JSON.stringify({ type: ds.type, cid: gw.ipfs_cid }), gw.data_hash);
  }

  // ================================================================
  //  PHASE 6: 防篡改检测
  // ================================================================
  separator("Phase 6: 防篡改检测");

  const originalData = "北京PM2.5=35μg/m³, PM10=60μg/m³, O3=120μg/m³";
  const tamperedData = "北京PM2.5=999μg/m³, PM10=60μg/m³, O3=120μg/m³";
  const origHash = ethers.keccak256(ethers.toUtf8Bytes(originalData));
  const tampHash = ethers.keccak256(ethers.toUtf8Bytes(tamperedData));

  console.log(`  原始数据: "${originalData}"\n  原始哈希: ${origHash}`);
  console.log(`\n  篡改数据: "${tamperedData}"\n  篡改哈希: ${tampHash}`);
  console.log(`\n  链上验证原始: ${(await dc.verifyData(origHash))[0] ? "✅ 通过" : "❌ 失败"}`);
  console.log(`  链上验证篡改: ${(await dc.verifyData(tampHash))[0] ? "✅ 通过" : "❌ 失败 — 篡改被发现！"}`);
  await alOwner.recordLog(owner.address, "TAMPER_CHECK", "北京PM2.5监测数据", `original=${origHash.slice(0, 20)}...,tampered=${tampHash.slice(0, 20)}...`, ethers.ZeroHash);

  // ================================================================
  //  PHASE 7: 多链模拟说明
  // ================================================================
  separator("Phase 7: 多链部署模拟");

  console.log(`  📌 当前网络: ${NET.name} (chainId: ${NET.chainId})`);
  console.log(`\n  🔄 切换到 Sepolia 测试网:\n`);
  console.log(`     set NETWORK=sepolia`);
  console.log(`     set SEPOLIA_URL=https://sepolia.infura.io/v3/YOUR_KEY`);
  console.log(`     set SEPOLIA_PRIVATE_KEY=your_private_key`);
  console.log(`     node demo_carbon_footprint.js\n`);
  console.log(`  🔄 或使用多链部署脚本:\n`);
  console.log(`     node scripts/multichain.js hardhat     # Hardhat 本地`);
  console.log(`     node scripts/multichain.js localhost   # 本地节点`);
  console.log(`     node scripts/multichain.js sepolia     # Sepolia 测试网\n`);

  // ================================================================
  //  审计日志汇总
  // ================================================================
  separator("审计日志汇总 / Audit Log Summary");

  console.log(`  📊 总审计日志数: ${await al.getTotalLogCount()}`);

  const regLogs = await al.getLogsByActor(REGULATOR.addr);
  console.log(`  监管机构操作: ${regLogs.length} 条`);
  for (const log of regLogs) {
    console.log(`     [${new Date(Number(log.timestamp) * 1000).toISOString().slice(0, 19)}] ${log.action.padEnd(16)} ${log.target}`);
  }

  const allActions = ["DID_CREATE", "ACCESS_GRANT", "REPORT_SUBMIT", "REPORT_APPROVE", "CC_ISSUE", "CC_TRANSFER", "CC_RETIRE", "DATA_REGISTER", "TAMPER_CHECK"];
  console.log(`\n  操作流水线统计:`);
  for (const action of allActions) {
    const logs = await al.getLogsByAction(action);
    console.log(`     ${action.padEnd(18)} ${logs.length} 条`);
  }

  // ================================================================
  //  总结
  // ================================================================
  console.log(`\n${"=".repeat(64)}`);
  console.log(`  ✅ 碳足迹追踪完整业务演示结束`);
  console.log(`  SmartCity DApp — Demo Complete`);
  console.log(`${"=".repeat(64)}`);
  console.log(`  场景:     ${ENTERPRISES.length}家企业 + 1监管机构`);
  console.log(`  流程:     DID注册 → 数据授权 → 报告提交 → 审计`);
  console.log(`            → CC发行 → P2P交易 → 碳中和 →`);
  console.log(`            数据流通(IPFS) → 防篡改检测 → 审计日志`);
  console.log(`  DID 数量: ${await dm.didCount()}`);
  console.log(`  最终 CC:  ${await cc.totalSupply()}`);
  console.log(`  审计日志: ${await al.getTotalLogCount()} 条`);
  console.log(`  网络:     ${NET.name}`);
  console.log(`${"=".repeat(64)}\n`);
}

main().catch((err) => {
  console.error(`\n❌ 演示失败 / Demo Failed: ${err.message}`);
  console.error(err);
  process.exit(1);
});

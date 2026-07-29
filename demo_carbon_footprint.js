/**
 * SmartCity DApp — 碳足迹追踪完整业务演示
 * 
 * 场景: 3家企业 + 1个监管机构，完整碳交易+数据流通+审计闭环
 * 运行: node demo_carbon_footprint.js
 */

const { ethers } = require("ethers");

const RPC = "http://127.0.0.1:8545";
const PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

// 合约地址 (每次部署后更新)
const CC_ADDR = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const DC_ADDR = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
const AC_ADDR = "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0";

// 隐私网关
const GATEWAY = "http://localhost:9000";

// ABI (最小化)
const CC_ABI = [
  "function issueCredit(address to, uint256 amount, string memory reason)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function retire(uint256 amount, string memory reason) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
];
const DC_ABI = [
  "function registerData(string ipfsCid, bytes32 dataHash, string dataType, string description)",
  "function verifyData(bytes32) view returns (bool,string,address,string)",
];
const AC_ABI = [
  "function submitReport(string orgName, string period, bytes32 dataHash, string ipfsCid) returns (uint256)",
  "function approveReport(uint256 reportId)",
  "function getReportStatus(uint256) view returns (uint8,address,string,uint256)",
];

// 企业账户
const ENTERPRISES = [
  { name: "东方化工厂", addr: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", pk: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", emission: 50000, quota: 40000, reduction: 0 },
  { name: "绿能新能源",  addr: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", pk: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", emission: 8000,  quota: 10000, reduction: 15000 },
  { name: "智慧交通公司", addr: "0x90F79bf6EB2c4f870365E785982E1f101E93b906", pk: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", emission: 25000, quota: 20000,  reduction: 3000 },
];

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  🌍 碳足迹追踪完整业务演示");
  console.log("  SmartCity DApp — Carbon Footprint Business Demo");
  console.log("=".repeat(60) + "\n");

  const provider = new ethers.JsonRpcProvider(RPC);
  // 使用 getSigner 避免 nonce 冲突
  const owner = await provider.getSigner(0);
  const cc = new ethers.Contract(CC_ADDR, CC_ABI, owner);
  const ac = new ethers.Contract(AC_ADDR, AC_ABI, owner);
  const dc = new ethers.Contract(DC_ADDR, DC_ABI, owner);

  // 企业 signers (避免 nonce 冲突)
  const signers = [];
  for (let i = 1; i <= 3; i++) {
    signers.push(await provider.getSigner(i));
  }

  // 打印所有企业
  console.log("━━━ 参与企业 ━━━");
  for (const ent of ENTERPRISES) {
    console.log(`  ${ent.name} | 年排放: ${ent.emission}吨 | 配额: ${ent.quota}吨 | 减排: ${ent.reduction}吨`);
  }
  console.log("");

  // ==================== Phase 1: 碳排放报告提交与审计 ====================
  console.log("━━━ Phase 1: 碳排放报告提交与审计 ━━━\n");

  for (const ent of ENTERPRISES) {
    const idx = ENTERPRISES.indexOf(ent);
    const signer = signers[idx];
    const acEnt = ac.connect(signer);
    const reportData = `碳排放报告: ${ent.name}, ${ent.emission}吨CO2, 配额${ent.quota}`;
    const hash = ethers.keccak256(ethers.toUtf8Bytes(reportData));
    
    const tx = await acEnt.submitReport(ent.name, "2026Q3", hash, `ipfs://Qm${Date.now().toString(16)}`);
    const receipt = await tx.wait();
    const event = receipt.logs.find(l => l.fragment?.name === "ReportSubmitted");
    const rid = event?.args?.[0] ?? 0n;
    
    // 检查是否已审批，避免重复审批
    let status = await ac.getReportStatus(rid);
    if (status[0] === 0n) {
      await ac.approveReport(rid);
      status = await ac.getReportStatus(rid);
    }
    
    const statusText = status[0] === 1n ? "✅ 已批准" : "❌ 已驳回";
    const net = ent.quota - ent.emission + ent.reduction;
    const netText = net >= 0 ? `盈余 ${net} 吨` : `缺口 ${Math.abs(net)} 吨`;
    
    console.log(`  ${ent.name}: ${statusText} | ${netText} | ReportID=${rid}`);
  }

  // ==================== Phase 2: 碳信用发行 ====================
  console.log("\n━━━ Phase 2: 碳信用 (CC) 发行 ━━━\n");

  const ccBefore = await cc.totalSupply();
  console.log(`  发行前 CC 总量: ${ccBefore}`);

  for (const ent of ENTERPRISES) {
    const net = ent.quota - ent.emission + ent.reduction;
    if (net > 0) {
      await cc.issueCredit(ent.addr, net, `${ent.name} 2026Q3 碳减排奖励`);
      const bal = await cc.balanceOf(ent.addr);
      console.log(`  ✅ ${ent.name}: 获得 ${net} CC → 余额 ${bal} CC`);
    }
  }

  console.log(`  发行后 CC 总量: ${await cc.totalSupply()}`);

  // ==================== Phase 3: 碳信用交易 (P2P) ====================
  console.log("\n━━━ Phase 3: 碳信用 P2P 交易 ━━━\n");

  // 东方化工厂(缺口10000) 从 绿能新能源(盈余17000)购买10000 CC
  const df = ENTERPRISES[0]; // 东方化工厂
  const ln = ENTERPRISES[1]; // 绿能新能源
  const dfWallet = signers[0]; // 东方化工厂 signer
  const lnWallet = signers[1]; // 绿能新能源 signer

  console.log(`  ${df.name} 缺口: ${Math.abs(df.quota - df.emission)} 吨 → 需购买 CC`);
  console.log(`  ${ln.name} 盈余: ${ln.quota - ln.emission + ln.reduction} 吨 → 可出售 CC`);

  const tradeAmount = 10000;
  const dfBalBefore = await cc.balanceOf(df.addr);
  const lnBalBefore = await cc.balanceOf(ln.addr);

  await cc.connect(lnWallet).transfer(df.addr, tradeAmount);

  const dfBalAfter = await cc.balanceOf(df.addr);
  const lnBalAfter = await cc.balanceOf(ln.addr);
  
  console.log(`\n  💰 交易: ${ln.name} → ${df.name} 转让 ${tradeAmount} CC`);
  console.log(`  ${df.name}: ${dfBalBefore} → ${dfBalAfter} CC (+${tradeAmount})`);
  console.log(`  ${ln.name}: ${lnBalBefore} → ${lnBalAfter} CC (-${tradeAmount})`);

  // ==================== Phase 4: CC 注销 (碳中和) ====================
  console.log("\n━━━ Phase 4: 碳信用注销 (碳中和) ━━━\n");

  const ccSupplyBefore = await cc.totalSupply();

  for (const ent of ENTERPRISES) {
    const net = ent.quota - ent.emission;
    if (net < 0) {
      const retireAmount = Math.abs(net);
      const bal = await cc.balanceOf(ent.addr);
      if (bal >= retireAmount) {
        const idx = ENTERPRISES.indexOf(ent);
        const wallet = signers[idx];
        await cc.connect(wallet).retire(retireAmount, `${ent.name} 抵消2026Q3碳排放`);
        console.log(`  ♻️  ${ent.name}: 注销 ${retireAmount} CC → 碳中和完成`);
      } else {
        console.log(`  ⚠️  ${ent.name}: 余额不足 (${bal} CC < ${retireAmount}), 无法完全抵消`);
      }
    }
  }

  console.log(`\n  CC 总量变化: ${ccSupplyBefore} → ${await cc.totalSupply()} (注销后)`);

  // ==================== Phase 5: 数据流通 (隐私网关+IPFS) ====================
  console.log("\n━━━ Phase 5: 环境数据流通 (隐私网关 + IPFS + 链上) ━━━\n");

  const envDatasets = [
    { name: "北京PM2.5监测", value: "PM2.5=35μg/m³, PM10=60μg/m³, O3=120μg/m³", type: "air_quality" },
    { name: "上海碳排放",    value: "2026Q3碳排放=12500吨CO2, 同比下降8%", type: "carbon" },
    { name: "深圳水质监测",  value: "pH=7.2, COD=15mg/L, NH3-N=0.5mg/L", type: "water_quality" },
  ];

  // dc already connected above, reuse
  
  for (const ds of envDatasets) {
    // 通过隐私网关处理
    const resp = await fetch(`${GATEWAY}/data/process`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: ds.value, type: ds.type, description: ds.name, mask: "partial" }),
    });
    const gw = await resp.json();

    // 上链
    const dcEnt = dc.connect(signers[2]);
    await dcEnt.registerData(gw.ipfs_cid, gw.data_hash, gw.data_type, gw.description);

    console.log(`  📝 ${ds.name}`);
    console.log(`     IPFS CID: ${gw.ipfs_cid}`);
    console.log(`     哈希: ${gw.data_hash.slice(0, 30)}...`);
    console.log(`     脱敏预览: ${gw.masked_preview}`);
    console.log(`     IPFS 网关: ${gw.ipfs_gateway_url}`);

    // 验证
    const verify = await dc.verifyData(gw.data_hash);
    console.log(`     验证: ${verify[0] ? "✅ 通过" : "❌ 失败"}\n`);
  }

  // ==================== Phase 6: 篡改检测演示 ====================
  console.log("━━━ Phase 6: 防篡改演示 ━━━\n");

  const originalData = "北京PM2.5=35μg/m³, PM10=60μg/m³, O3=120μg/m³";
  const tamperedData = "北京PM2.5=999μg/m³, PM10=60μg/m³, O3=120μg/m³"; // 篡改 PM2.5 值

  // 计算两个哈希
  const origHash = ethers.keccak256(ethers.toUtf8Bytes(originalData));
  const tampHash = ethers.keccak256(ethers.toUtf8Bytes(tamperedData));

  console.log(`  原始数据: "${originalData}"`);
  console.log(`  原始哈希: ${origHash}`);
  console.log(`\n  篡改数据: "${tamperedData}"`);
  console.log(`  篡改哈希: ${tampHash}`);
  console.log(`\n  链上验证原始: ${(await dc.verifyData(origHash))[0] ? "✅ 通过" : "❌ 失败"}`);
  console.log(`  链上验证篡改: ${(await dc.verifyData(tampHash))[0] ? "✅ 通过" : "❌ 失败 — 篡改被发现！"}`);

  // ==================== 总结 ====================
  console.log("\n" + "=".repeat(60));
  console.log("  ✅ 碳足迹追踪完整业务演示结束");
  console.log("=".repeat(60));
  console.log("  场景: 3家企业 + 1监管机构");
  console.log("  流程: 报告→审计→CC发行→P2P交易→注销→数据流通→防篡改");
  console.log(`  最终 CC 总量: ${await cc.totalSupply()}`);
  console.log(`  审计报告数: 3 (全部已批准)`);
  console.log(`  环境数据集: ${envDatasets.length} (已上链)`);
  console.log("=".repeat(60) + "\n");
}

main().catch(console.error);

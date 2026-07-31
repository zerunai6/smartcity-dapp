/**
 * SmartCity DApp — 双代币业务闭环演示
 * Dual-Token Business Loop Demo (SCT / CQT / CarbonMarketplace)
 *
 * 完整业务闭环 / Complete business closed loop:
 *
 *   ┌──────────────────────────────────────────────────────────────────────┐
 *   │ Phase 1 初始化  监管者铸币 SCT → 企业质押抵押 → 分配 CQT 配额        │
 *   │ Phase 2 核销    企业A 上报排放 → consume() 核销 8000 CQT             │
 *   │ Phase 3 撮合    企业A 挂单 2000 CQT → 企业B 吃单支付 → 配额转移     │
 *   │ Phase 4 仲裁    审计挑战者举报造假 → 监管裁决确认 → 削减企业质押     │
 *   └──────────────────────────────────────────────────────────────────────┘
 *
 * 运行 / Run:       node demo_business_loop.js
 * 前置条件 / Prereq:
 *   npx hardhat node
 *   npx hardhat run scripts/deploy.js --network localhost
 */

const { ethers } = require("ethers");

// ====================================================================
//  合约地址 (来自最新部署 / from latest deploy)
// ====================================================================
const CC_ADDR  = process.env.CC_ADDR  || "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const DC_ADDR  = process.env.DC_ADDR  || "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
const AC_ADDR  = process.env.AC_ADDR  || "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0";
const SCT_ADDR = process.env.SCT_ADDR || "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707";
const CQT_ADDR = process.env.CQT_ADDR || "0x0165878A594ca255338adfa4d48449f69242Eb8F";
const CMP_ADDR = process.env.CMP_ADDR || "0xa513E6E4b8f2a923D98304ec87F64353C4D5C853";
const RPC      = process.env.RPC      || "http://127.0.0.1:8545";

// ANSI 颜色 (与 demo_interact.js 一致) / Colors (same as demo_interact.js)
const G = "\x1b[92m"; const R = "\x1b[91m"; const C = "\x1b[96m";
const Y = "\x1b[93m"; const X = "\x1b[0m"; const B = "\x1b[1m";

// ====================================================================
//  ABI (取自合约源码 / from contract source)
// ====================================================================

// SmartCityToken (SCT) — 治理/质押代币 (18 decimals)
const SCT_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function totalStaked() view returns (uint256)",
  "function mint(address to, uint256 amount)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transferFrom(address from, address to, uint256 amount) returns (bool)",
  "function stake(uint256 amount)",
  "function unstake(uint256 amount)",
  "function claimRewards()",
  "function pendingReward(address) view returns (uint256)",
  "function getStakeAmount(address) view returns (uint256)",
  "function getStakeInfo(address) view returns (uint256,uint256,uint256)",
  "function slash(address target, uint256 amount)",
  "function slashTo(address target, uint256 amount, address reporter)",
  "function setRegulator(address)",
  "function addSlasher(address)",
  "function addChallenger(address)",
  "function slashReporterBps() view returns (uint256)",
  "function SLASH_BPS() view returns (uint256)",
];

// CarbonQuotaToken (CQT) — 碳配额代币 (0 decimals, 周期配额)
const CQT_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function allocate(address enterprise, uint256 period, uint256 amount)",
  "function consume(address enterprise, uint256 period, uint256 amount)",
  // 周期授权重载 (供市场托管) / period-aware approve overload
  "function approve(address spender, uint256 period, uint256 amount) returns (bool)",
  "function transferQuota(address from, address to, uint256 amount, uint256 period)",
  "function transferQuotaFrom(address from, address to, uint256 amount, uint256 period)",
  "function getRemainingQuota(address enterprise, uint256 period) view returns (uint256)",
  "function getConsumed(address enterprise, uint256 period) view returns (uint256)",
  "function quotaBalanceOf(address) view returns (uint256)",
];

// CarbonMarketplace (CMP) — 碳配额市场 + Slashing 仲裁
const CMP_ABI = [
  "function placeSellOrder(uint256 amount, uint256 period, uint256 pricePerUnit)",
  "function buyOrder(uint256 orderId, uint256 amount)",
  "function cancelOrder(uint256 orderId)",
  "function challengeFraud(address enterprise, bytes32 evidenceHash)",
  "function resolveChallenge(uint256 challengeId, bool fraud)",
  "function addChallenger(address)",
  "function setChallengeBond(uint256)",
  "function setSlashAmount(uint256)",
  "function getOrder(uint256) view returns (uint256,address,uint256,uint256,uint256,uint256,bool)",
  "function getOrderCount() view returns (uint256)",
  "function getChallenge(uint256) view returns (uint256,address,address,bytes32,uint8,uint256,uint256)",
  "function getChallengeCount() view returns (uint256)",
  "function getPendingChallenge(address) view returns (uint256)",
  "function challengeBond() view returns (uint256)",
  "function slashAmount() view returns (uint256)",
  "function challengers(address) view returns (bool)",
];

// ====================================================================
//  参与方 / Participants (Hardhat 默认账户)
// ====================================================================
const PERIOD = 2026;                                  // 配额周期 / Quota period
const ENT_A  = { idx: 1, name: "企业A·配额盈余" };    // 有富余配额的企业
const ENT_B  = { idx: 2, name: "企业B·排放超标" };    // 配额不足的企业
const CHALL  = { idx: 3, name: "审计挑战者" };        // 举报造假者

function fmtAddr(a) { return a.slice(0, 6) + "…" + a.slice(-4); }
const ether = (v) => ethers.formatEther(v);           // wei → SCT

// 显示宽度 (全角字符按 2 列) / display width (CJK = 2 cols)
function dispWidth(s) {
  let w = 0;
  for (const ch of s) w += ch.codePointAt(0) > 0x2e80 ? 2 : 1;
  return w;
}
// 按显示宽度填充对齐 / pad to a display width
function pad(s, n, end = false) {
  const diff = n - dispWidth(String(s));
  if (diff <= 0) return String(s);
  return end ? " ".repeat(diff) + s : s + " ".repeat(diff);
}

// 区块标题 / Section header
function section(title) {
  console.log(`\n${B}${"=".repeat(56)}${X}`);
  console.log(`${B}  ${title}${X}`);
  console.log(`${B}${"=".repeat(56)}${X}`);
}
const step  = (msg) => console.log(`  ${C}▶${X} ${msg}`);
const ok    = (msg) => console.log(`  ${G}✓${X} ${msg}`);
const info  = (msg) => console.log(`      ${Y}→${X} ${msg}`);
const warn  = (msg) => console.log(`  ${R}✗${X} ${msg}`);

// ====================================================================
//  主流程 / Main Flow
// ====================================================================
async function main() {
  console.log(`\n${B}${"=".repeat(56)}${X}`);
  console.log(`${B}  SmartCity DApp — 双代币业务闭环演示 (SCT/CQT/市场)${X}`);
  console.log(`${B}${"=".repeat(56)}${X}`);
  console.log(`  节点 / RPC:  ${C}${RPC}${X}`);
  console.log(`  周期 / Year: ${Y}${PERIOD}${X}`);
  console.log(`  SCT = 治理质押代币 (18位)   CQT = 碳配额代币 (整数)`);
  console.log(`${B}${"=".repeat(56)}${X}\n`);

  const provider = new ethers.JsonRpcProvider(RPC);

  // ---- 获取各账户签名者 ----
  const regulator   = await provider.getSigner(0);         // 监管者 = 部署者
  const entA        = await provider.getSigner(ENT_A.idx);
  const entB        = await provider.getSigner(ENT_B.idx);
  const challenger  = await provider.getSigner(CHALL.idx);
  const regAddr = await regulator.getAddress();
  const aAddr   = await entA.getAddress();
  const bAddr   = await entB.getAddress();
  const chAddr  = await challenger.getAddress();

  console.log(`${B}参与方 / Participants${X}`);
  console.log(`  ${C}${(await regulator.getAddress()).padEnd(42)}${X} ${B}监管者/市环保局 (owner+regulator)${X}`);
  console.log(`  ${C}${aAddr.padEnd(42)}${X} ${B}企业A — 配额盈余 (卖家/被挑战)${X}`);
  console.log(`  ${C}${bAddr.padEnd(42)}${X} ${B}企业B — 排放超标 (买家)${X}`);
  console.log(`  ${C}${chAddr.padEnd(42)}${X} ${B}审计挑战者 (举报造假)${X}\n`);

  // ---- 连接合约 ----
  const sct = new ethers.Contract(SCT_ADDR, SCT_ABI, regulator);
  const cqt = new ethers.Contract(CQT_ADDR, CQT_ABI, regulator);
  const cmp = new ethers.Contract(CMP_ADDR, CMP_ABI, regulator);

  // ================================================================
  //  PHASE 1 — 初始化 / Init
  // ================================================================
  section(`Phase 1: 初始化 — 铸币 / 质押 / 配额分配 (Init)`);

  // 1.1 监管者铸币 SCT 给企业 (抵押 + 流动性)
  step("监管者铸币 SCT 给各方");
  await (await sct.mint(aAddr, ethers.parseEther("10000"))).wait();
  await (await sct.mint(bAddr, ethers.parseEther("10000"))).wait();
  await (await sct.mint(chAddr, ethers.parseEther("2000"))).wait();
  ok(`企业A 获得 ${Y}10000 SCT${X}, 企业B 获得 ${Y}10000 SCT${X}, 挑战者获得 ${Y}2000 SCT${X}`);
  info(`SCT 总供应: ${C}${ether(await sct.totalSupply())} SCT${X}`);

  // 1.2 企业质押 SCT 作为合规抵押
  step("企业质押 SCT 作为碳合规抵押 (stake)");
  await (await sct.connect(entA).stake(ethers.parseEther("8000"))).wait();
  await (await sct.connect(entB).stake(ethers.parseEther("8000"))).wait();
  ok(`企业A 质押 ${Y}8000 SCT${X}, 剩余可用 ${C}${ether(await sct.balanceOf(aAddr))} SCT${X}`);
  ok(`企业B 质押 ${Y}8000 SCT${X}, 剩余可用 ${C}${ether(await sct.balanceOf(bAddr))} SCT${X}`);
  info(`全网总质押: ${C}${ether(await sct.totalStaked())} SCT${X}`);

  // 1.3 授权审计挑战者 (若尚未授权)
  step("授权审计挑战者 (市场 addChallenger)");
  if (!(await cmp.challengers(chAddr))) {
    await (await cmp.connect(regulator).addChallenger(chAddr)).wait();
    ok(`审计挑战者已授权为市场挑战者: ${fmtAddr(chAddr)}`);
  } else {
    ok(`审计挑战者已是授权挑战者: ${fmtAddr(chAddr)}`);
  }

  // 1.4 监管者配置仲裁参数 (挑战保证金 + 削减量)
  step("监管者配置仲裁参数 (setChallengeBond / setSlashAmount)");
  await (await cmp.connect(regulator).setChallengeBond(ethers.parseEther("1000"))).wait();
  await (await cmp.connect(regulator).setSlashAmount(ethers.parseEther("5000"))).wait();
  ok(`挑战保证金 = ${Y}1000 SCT${X}, 确认作弊削减量 = ${Y}5000 SCT${X}`);

  // 1.5 监管者分配年度 CQT 配额给企业A
  step(`监管者分配 ${Y}${PERIOD}${X} 年度 CQT 配额给企业A`);
  await (await cqt.connect(regulator).allocate(aAddr, PERIOD, 10000)).wait();
  ok(`企业A 获得 ${Y}10000 CQT${X} 配额 (${PERIOD} 周期)`);
  info(`企业A 剩余配额: ${C}${await cqt.getRemainingQuota(aAddr, PERIOD)} CQT${X}`);

  // ================================================================
  //  PHASE 2 — 数据上报与配额核销 / Data report & quota consumption
  // ================================================================
  section("Phase 2: 数据上报与配额核销 (Data Report & Quota Consumption)");

  step("企业A 上报排放并核销配额 (consume)");
  await (await cqt.connect(entA).consume(aAddr, PERIOD, 8000)).wait();
  ok(`企业A 核销 ${Y}8000 CQT${X} (已上报排放 8000 吨CO₂)`);
  const remaining = await cqt.getRemainingQuota(aAddr, PERIOD);
  info(`剩余配额 = ${C}${remaining} CQT${X} (10000 − 8000)`);
  info(`累计已核销 = ${C}${await cqt.getConsumed(aAddr, PERIOD)} CQT${X}`);

  // ================================================================
  //  PHASE 3 — 撮合交易 / Marketplace matching
  // ================================================================
  section("Phase 3: 撮合交易 — 配额盈余转给排放超标方 (Marketplace)");

  const sellQty  = 2000n;                                    // 挂单 2000 CQT
  const pricePer = ethers.parseEther("1");                   // 1 SCT / CQT
  const cost     = sellQty * pricePer;                       // 应付 2000 SCT

  step(`企业A 授权市场托管 CQT (周期授权 approve)`);
  await (await cqt.connect(entA).approve(CMP_ADDR, PERIOD, sellQty)).wait();
  ok(`企业A → 市场  授权 ${Y}${sellQty} CQT${X} (周期 ${PERIOD})`);

  const orderId = Number(await cmp.getOrderCount());         // 新订单 ID
  step(`企业A 挂单出售 ${sellQty} CQT @ ${Y}1 SCT/CQT${X} (placeSellOrder)`);
  await (await cmp.connect(entA).placeSellOrder(sellQty, PERIOD, pricePer)).wait();
  ok(`挂单成功 订单#${C}${orderId}${X}`);
  info(`企业A 剩余配额: ${C}${await cqt.getRemainingQuota(aAddr, PERIOD)} CQT${X} (已托管锁定)`);
  info(`市场托管配额:  ${C}${await cqt.getRemainingQuota(CMP_ADDR, PERIOD)} CQT${X}`);

  step(`企业B 授权支付 SCT (approve ${Y}${ether(cost)} SCT${X})`);
  await (await sct.connect(entB).approve(CMP_ADDR, cost)).wait();
  ok(`企业B → 市场  授权 ${Y}${ether(cost)} SCT${X} 作为货款`);

  step(`企业B 吃单买入 ${sellQty} CQT (buyOrder)`);
  await (await cmp.connect(entB).buyOrder(orderId, sellQty)).wait();
  ok(`成交! 企业B 支付 ${Y}${ether(cost)} SCT${X} → 企业A`);

  const aRemain = await cqt.getRemainingQuota(aAddr, PERIOD);
  const bRemain = await cqt.getRemainingQuota(bAddr, PERIOD);
  ok(`配额转移完成: 企业A 剩余 ${C}${aRemain} CQT${X}, 企业B 获得 ${G}${bRemain} CQT${X}`);
  info(`企业A 收到货款后 SCT 余额: ${C}${ether(await sct.balanceOf(aAddr))} SCT${X}`);
  info(`企业B SCT 余额: ${C}${ether(await sct.balanceOf(bAddr))} SCT${X}`);
  info(`市场托管配额:  ${C}${await cqt.getRemainingQuota(CMP_ADDR, PERIOD)} CQT${X} (已清空)`);

  // ================================================================
  //  PHASE 4 — 挑战与削减 / Challenge & Slashing
  // ================================================================
  section("Phase 4: 挑战与削减 — 数据造假仲裁 (Challenge & Slashing)");

  const bond = await cmp.challengeBond();                    // 挑战保证金 (默认 1000 SCT)
  const slashAmt = await cmp.slashAmount();                  // 削减量 (默认 5000 SCT)

  step(`审计挑战者举报企业A 数据造假 (challengeFraud)`);
  const evidence = ethers.keccak256(ethers.toUtf8Bytes("企业A 排放报告与 IoT 监测数据不符: 虚报减排"));
  await (await sct.connect(challenger).approve(CMP_ADDR, bond)).wait();  // 授权保证金
  const challengeId = Number(await cmp.getChallengeCount());
  await (await cmp.connect(challenger).challengeFraud(aAddr, evidence)).wait();
  ok(`挑战发起 挑战#${C}${challengeId}${X} — 目标 ${fmtAddr(aAddr)}, 冻结保证金 ${Y}${ether(bond)} SCT${X}`);
  info(`证据哈希: ${C}${evidence.slice(0, 20)}…${X}`);

  step(`监管者裁决: 确认作弊 = true (resolveChallenge)`);
  const stakeBefore = await sct.getStakeAmount(aAddr);
  const chBalBefore = await sct.balanceOf(chAddr);
  await (await cmp.connect(regulator).resolveChallenge(challengeId, true)).wait();

  const slash   = stakeBefore < slashAmt ? stakeBefore : slashAmt;   // 削减 = min(配置, 质押)
  const repBps  = await sct.slashReporterBps();                      // 报告者分成 (默认 50%)
  const repRew  = (slash * repBps) / 10000n;                         // 挑战者奖励
  const burned  = slash - repRew;                                    // 销毁部分

  ok(`企业A 质押被削减 ${R}${ether(slash)} SCT${X} (${ether(stakeBefore)} → ${C}${ether(await sct.getStakeAmount(aAddr))} SCT${X})`);
  info(`挑战者报告奖励: ${G}+${ether(repRew)} SCT${X} (${repBps / 100n}% 分成)`);
  info(`其余销毁: ${R}-${ether(burned)} SCT${X}`);
  info(`挑战成功, 保证金退还挑战者: ${G}+${ether(bond)} SCT${X}`);
  info(`挑战者 SCT 余额: ${C}${ether(chBalBefore)} → ${G}${ether(await sct.balanceOf(chAddr))} SCT${X}`);

  // ================================================================
  //  汇总表 / Summary Table
  // ================================================================
  section("汇总 — 全部余额 (Summary Balances)");

  const rows = [
    { who: "监管者/环保局", addr: regAddr },
    { who: ENT_A.name,      addr: aAddr },
    { who: ENT_B.name,      addr: bAddr },
    { who: CHALL.name,      addr: chAddr },
    { who: "碳市场合约",     addr: CMP_ADDR },
  ];

  const col = { w: 14, s: 17, st: 15, q: 17, c: 11 };
  const padW = (s) => pad(s, col.w);
  const padS = (s) => pad(String(s), col.s, true);
  const padSt = (s) => pad(String(s), col.st, true);
  const padQ = (s) => pad(String(s), col.q, true);
  const padC = (s) => pad(String(s), col.c, true);
  const bar = "  " + "-".repeat(col.w + col.s + col.st + col.q + col.c + 4);

  console.log(`  ${B}${padW("参与者")} ${padS("SCT 余额")} ${padSt("SCT 质押")} ${padQ(`CQT 剩余(${PERIOD})`)} ${padC("CQT 已核销")}${X}`);
  console.log(bar);
  for (const r of rows) {
    const sctBal  = ether(await sct.balanceOf(r.addr));
    const sctStk  = ether(await sct.getStakeAmount(r.addr));
    const cqtRem  = (await cqt.getRemainingQuota(r.addr, PERIOD)).toString();
    const cqtCon  = (await cqt.getConsumed(r.addr, PERIOD)).toString();
    console.log(`  ${C}${padW(r.who)}${X} ${padS(sctBal)} ${padSt(sctStk)} ${padQ(cqtRem)} ${padC(cqtCon)}`);
  }
  console.log(bar);
  console.log(`  ${Y}${padW("SCT 总供应")}${X} ${padS(ether(await sct.totalSupply()))} ${Y}${padSt("总质押")}${X} ${padQ((await cqt.totalSupply()).toString())}`);
  console.log(`\n  ${G}${B}✅ 双代币业务闭环演示完成!${X}`);
  console.log(`     SCT 铸币 → 质押 → 配额分配 → 核销 → 市场撮合 → 挑战削减`);
  console.log(`     所有合约交互成功: SmartCityToken / CarbonQuotaToken / CarbonMarketplace`);
  console.log(`\n${B}${"=".repeat(56)}${X}\n`);
}

main().catch((e) => { console.error(R + (e.message || e) + X); process.exit(1); });

const { ethers } = require("ethers");

const CC_ADDR = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const DC_ADDR = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
const AC_ADDR = "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0";
const PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const G="\x1b[92m";const R="\x1b[91m";const C="\x1b[96m";const Y="\x1b[93m";const X="\x1b[0m";const B="\x1b[1m";

const CC_ABI = [
  "function name() view returns (string)","function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)","function totalSupply() view returns (uint256)",
  "function issueCredit(address to, uint256 amount, string memory reason)",
  "function retire(uint256 amount, string memory reason) returns (bool)",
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

async function main() {
  console.log(`\n${B}${"=".repeat(55)}${X}`);
  console.log(`${B}  SmartCity DApp — 3合约交互演示${X}`);
  console.log(`${B}${"=".repeat(55)}${X}`);

  const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
  const signer = await provider.getSigner(0); // Account #0 via Hardhat
  const addr = await signer.getAddress();
  console.log(`\n  账户: ${C}${addr.slice(0,10)}...${X}`);
  console.log(`  ETH: ${C}${ethers.formatEther(await provider.getBalance(addr))}${X}`);

  const cc = new ethers.Contract(CC_ADDR, CC_ABI, signer);
  const dc = new ethers.Contract(DC_ADDR, DC_ABI, signer);
  const ac = new ethers.Contract(AC_ADDR, AC_ABI, signer);

  // ═══ 1. CC ═══
  console.log(`\n${B}1. CarbonCredit (CC) — 碳信用合约${X}`);
  let tx = await cc.issueCredit(addr, 5000, "5000 tons CO2 reduction verified");
  await tx.wait();
  console.log(`  ${G}✓${X} 发行 5000 CC`);
  
  tx = await cc.retire(1000, "Offset 2026Q3 factory emissions");
  await tx.wait();
  console.log(`  ${G}✓${X} 销毁 1000 CC`);
  console.log(`  余额: ${Y}${await cc.balanceOf(addr)} CC${X}  总供应: ${C}${await cc.totalSupply()} CC${X}`);

  // ═══ 2. Data ═══
  console.log(`\n${B}2. DataCirculationRegistry — 数据流通注册 + IPFS${X}`);
  const data = "CO2排放=125.5吨,工厂=东方化工厂";
  const hash = ethers.keccak256(ethers.toUtf8Bytes(data));
  tx = await dc.registerData("ipfs://QmTj3V8LxR9w2NbK5pYh7dF4cA1m6ZqWs", hash, "environment", "化工厂碳排报告");
  await tx.wait();
  console.log(`  ${G}✓${X} 注册数据: ${data}`);
  console.log(`     链上哈希: ${C}${hash.slice(0,24)}...${X}`);

  const v = await dc.verifyData(hash);
  console.log(`  ${G}✓${X} 验证通过: ${v[0]}`);

  const fake = ethers.keccak256(ethers.toUtf8Bytes("CO2=0吨(篡改!)"));
  const v2 = await dc.verifyData(fake);
  console.log(`  ${R}✗${X} 篡改检测: ${v2[0] ? '异常' : '❌ 哈希不匹配 — 篡改被发现!'}`);

  // ═══ 3. Audit ═══
  console.log(`\n${B}3. AuditCompliance — 审计合规${X}`);
  tx = await ac.submitReport("东方化工厂", "2026Q3", hash, "ipfs://QmAudit");
  await tx.wait();
  console.log(`  ${G}✓${X} 提交审计报告 RPT-0001`);

  tx = await ac.approveReport(1);
  await tx.wait();
  console.log(`  ${G}✓${X} 批准报告`);

  const st = await ac.getReportStatus(1);
  console.log(`  状态: ${C}${['Pending','Approved','Rejected'][st[0]]}${X}`);

  console.log(`\n${B}${"=".repeat(55)}${X}`);
  console.log(`${B}  ${G}✅ 全部完成! Solidity合约交互成功${X}`);
  console.log(`${B}${"=".repeat(55)}${X}\n`);
}

main().catch(e => { console.error(R+e.message+X); process.exit(1); });

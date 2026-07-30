/**
 * Hardhat Deployment Script
 * 部署所有 5 个合约: CarbonCreditManager, DataCirculationRegistry,
 * AuditCompliance, DIDManager, AuditLog
 *
 * 使用方式 / Usage:
 *   npx hardhat run scripts/deploy.js --network localhost
 */

const hre = require("hardhat");

async function main() {
  console.log("=".repeat(60));
  console.log("  Deploying SmartCity DApp — All Contracts");
  console.log("=".repeat(60) + "\n");

  // 1. CarbonCreditManager
  const CarbonCreditManager = await hre.ethers.getContractFactory("CarbonCreditManager");
  const cc = await CarbonCreditManager.deploy();
  await cc.waitForDeployment();
  const ccAddr = await cc.getAddress();
  console.log("  ✅ CarbonCreditManager     →", ccAddr);

  // 2. DataCirculationRegistry
  const DataCirculationRegistry = await hre.ethers.getContractFactory("DataCirculationRegistry");
  const dc = await DataCirculationRegistry.deploy();
  await dc.waitForDeployment();
  const dcAddr = await dc.getAddress();
  console.log("  ✅ DataCirculationRegistry →", dcAddr);

  // 3. AuditCompliance
  const AuditCompliance = await hre.ethers.getContractFactory("AuditCompliance");
  const ac = await AuditCompliance.deploy();
  await ac.waitForDeployment();
  const acAddr = await ac.getAddress();
  console.log("  ✅ AuditCompliance         →", acAddr);

  // 4. DIDManager
  const DIDManager = await hre.ethers.getContractFactory("DIDManager");
  const dm = await DIDManager.deploy();
  await dm.waitForDeployment();
  const dmAddr = await dm.getAddress();
  console.log("  ✅ DIDManager              →", dmAddr);

  // 5. AuditLog
  const AuditLog = await hre.ethers.getContractFactory("AuditLog");
  const al = await AuditLog.deploy();
  await al.waitForDeployment();
  const alAddr = await al.getAddress();
  console.log("  ✅ AuditLog                →", alAddr);

  console.log("\n" + "=".repeat(60));
  console.log("  🎉 All 5 contracts deployed successfully!");
  console.log("=".repeat(60) + "\n");

  // 输出可直接粘贴到 demo 脚本的常量
  console.log("  📝 Demo script constants:\n");
  console.log(`  const CC_ADDR  = "${ccAddr}";`);
  console.log(`  const DC_ADDR  = "${dcAddr}";`);
  console.log(`  const AC_ADDR  = "${acAddr}";`);
  console.log(`  const DM_ADDR  = "${dmAddr}";`);
  console.log(`  const AL_ADDR  = "${alAddr}";`);
  console.log("");
}

main().catch(console.error);

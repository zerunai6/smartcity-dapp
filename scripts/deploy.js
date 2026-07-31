/**
 * Hardhat Deployment Script
 * 部署所有 8 个合约: CarbonCreditManager, DataCirculationRegistry,
 * AuditCompliance, DIDManager, AuditLog,
 * SmartCityToken (SCT), CarbonQuotaToken (CQT), CarbonMarketplace (CMP)
 *
 * 新合约接线 / New-contract wiring:
 *   - sct.setRegulator(regulator)          → 设置 SCT 监管者
 *   - sct.addSlasher(marketplace.address)  → 授权市场可削减质押
 *   - cqt.setRegulator(regulator)          → 设置 CQT 监管者
 *   - cmp.addChallenger(deployer)          → 授权部署者为市场挑战者
 *
 * 使用方式 / Usage:
 *   npx hardhat run scripts/deploy.js --network localhost
 */

const hre = require("hardhat");

async function main() {
  console.log("=".repeat(60));
  console.log("  Deploying SmartCity DApp — All Contracts");
  console.log("=".repeat(60) + "\n");

  // Deployer = account 0, 同时兼任 regulator / Deployer doubles as the regulator
  const [deployer] = await hre.ethers.getSigners();
  const regulator = deployer;
  const regulatorAddress = regulator.address;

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

  // 6. SmartCityToken (SCT) — 治理/质押代币
  const SmartCityToken = await hre.ethers.getContractFactory("SmartCityToken");
  const sct = await SmartCityToken.deploy();
  await sct.waitForDeployment();
  const sctAddr = await sct.getAddress();
  console.log("  ✅ SmartCityToken (SCT)    →", sctAddr);

  // 7. CarbonQuotaToken (CQT) — 碳配额代币
  const CarbonQuotaToken = await hre.ethers.getContractFactory("CarbonQuotaToken");
  const cqt = await CarbonQuotaToken.deploy();
  await cqt.waitForDeployment();
  const cqtAddr = await cqt.getAddress();
  console.log("  ✅ CarbonQuotaToken (CQT)  →", cqtAddr);

  // 8. CarbonMarketplace (CMP) — 碳配额市场 + Slashing 仲裁
  const CarbonMarketplace = await hre.ethers.getContractFactory("CarbonMarketplace");
  const cmp = await CarbonMarketplace.deploy(sctAddr, cqtAddr, regulatorAddress);
  await cmp.waitForDeployment();
  const cmpAddr = await cmp.getAddress();
  console.log("  ✅ CarbonMarketplace (CMP) →", cmpAddr);

  console.log("\n" + "=".repeat(60));
  console.log("  🔗 Wiring the new contracts");
  console.log("=".repeat(60) + "\n");

  console.log("  👤 Deployer  =", deployer.address);
  console.log("  🏛  Regulator =", regulatorAddress);

  // Wiring step 1: sct.setRegulator(regulator)
  await (await sct.setRegulator(regulatorAddress)).wait();
  console.log("  🔗 sct.setRegulator(regulator)           ✅");

  // Wiring step 2: sct.addSlasher(marketplace.address)
  await (await sct.addSlasher(cmpAddr)).wait();
  console.log("  🔗 sct.addSlasher(marketplace.address)   ✅");

  // Wiring step 3: cqt.setRegulator(regulator)
  await (await cqt.setRegulator(regulatorAddress)).wait();
  console.log("  🔗 cqt.setRegulator(regulator)           ✅");

  // Wiring step 4: cmp.addChallenger(deployer)
  await (await cmp.addChallenger(deployer.address)).wait();
  console.log("  🔗 cmp.addChallenger(deployer)           ✅");

  console.log("\n" + "=".repeat(60));
  console.log("  🎉 All 8 contracts deployed & wired successfully!");
  console.log("=".repeat(60) + "\n");

  // 输出可直接粘贴到 demo 脚本的常量 / Copy-paste constants for demo scripts
  console.log("  📝 Demo script constants:\n");
  console.log(`  const CC_ADDR  = "${ccAddr}";`);
  console.log(`  const DC_ADDR  = "${dcAddr}";`);
  console.log(`  const AC_ADDR  = "${acAddr}";`);
  console.log(`  const DM_ADDR  = "${dmAddr}";`);
  console.log(`  const AL_ADDR  = "${alAddr}";`);
  console.log(`  const SCT_ADDR = "${sctAddr}";`);
  console.log(`  const CQT_ADDR = "${cqtAddr}";`);
  console.log(`  const CMP_ADDR = "${cmpAddr}";`);
  console.log(`  const REGULATOR_ADDR = "${regulatorAddress}";`);
  console.log("");
}

main().catch(console.error);

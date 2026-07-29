// Hardhat Deployment Script (CommonJS)
const hre = require("hardhat");

async function main() {
  console.log("Deploying SmartCity DApp contracts...\n");

  const CarbonCreditManager = await hre.ethers.getContractFactory("CarbonCreditManager");
  const cc = await CarbonCreditManager.deploy();
  await cc.waitForDeployment();
  console.log("CarbonCreditManager deployed to:", await cc.getAddress());

  const DataCirculationRegistry = await hre.ethers.getContractFactory("DataCirculationRegistry");
  const dc = await DataCirculationRegistry.deploy();
  await dc.waitForDeployment();
  console.log("DataCirculationRegistry deployed to:", await dc.getAddress());

  const AuditCompliance = await hre.ethers.getContractFactory("AuditCompliance");
  const ac = await AuditCompliance.deploy();
  await ac.waitForDeployment();
  console.log("AuditCompliance deployed to:", await ac.getAddress());

  console.log("\n✅ All 3 contracts deployed!");
}

main().catch(console.error);

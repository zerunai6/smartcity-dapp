/**
 * Multi-Chain Deployment Script
 * 多链部署支持 — Hardhat / Localhost / Sepolia 测试网
 *
 * 使用方式 / Usage:
 *   node scripts/multichain.js hardhat          # 本地 Hardhat 网络
 *   node scripts/multichain.js localhost        # 本地节点 (127.0.0.1:8545)
 *   node scripts/multichain.js sepolia          # Sepolia 测试网 (需要配置私钥和 RPC)
 *   node scripts/multichain.js                  # 默认: hardhat
 *
 * 环境变量配置 (.env) / Environment variables:
 *   SEPOLIA_URL=https://sepolia.infura.io/v3/YOUR_KEY
 *   SEPOLIA_PRIVATE_KEY=your_private_key_here
 *   ETHERSCAN_API_KEY=your_etherscan_api_key   # 用于合约验证
 */

const { ethers } = require("ethers");
const fs = require("fs");
const path = require("path");

// ============ 网络配置 / Network Configuration ============

const NETWORKS = {
  hardhat: {
    name: "Hardhat (Local Node)",
    chainId: 31337,  // Hardhat 默认 chainId
    rpc: "http://127.0.0.1:8545",
    // Hardhat 通过 hre.ethers 提供账户，不需要私钥
    // Hardhat provides accounts via hre.ethers, no private key needed
  },
  localhost: {
    name: "Localhost Node",
    chainId: 1337,
    rpc: "http://127.0.0.1:8545",
    // 默认使用 Hardhat 提供的测试账户 (index 0)
    // Default: use Hardhat test account (index 0)
    privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  },
  sepolia: {
    name: "Sepolia Testnet",
    chainId: 11155111,
    rpc: process.env.SEPOLIA_URL || "https://rpc.sepolia.org",
    // 必须设置环境变量 SEPOLIA_PRIVATE_KEY
    // Must set SEPOLIA_PRIVATE_KEY environment variable
    privateKey: process.env.SEPOLIA_PRIVATE_KEY || "",
    etherscanApiKey: process.env.ETHERSCAN_API_KEY || "",
    // 部署时的 gas 设置 / Gas settings for deployment
    gasLimit: 3000000,
    maxPriorityFeePerGas: ethers.parseUnits("2", "gwei"),
  },
};

// ============ 合约 ABI 和字节码加载 / Contract Loading ============

/**
 * 从 artifacts 目录加载合约的 ABI 和字节码
 * Load contract ABI and bytecode from artifacts directory
 * @param {string} contractName 合约名称 / Contract name
 * @returns {{ abi: Array, bytecode: string }}
 */
function loadContract(contractName) {
  const artifactsDir = path.join(__dirname, "..", "frontend", "src", "artifacts", "contracts");
  const artifactPath = path.join(artifactsDir, `${contractName}.sol`, `${contractName}.json`);

  if (!fs.existsSync(artifactPath)) {
    throw new Error(
      `Artifact not found: ${artifactPath}\n` +
      `Please run 'npx hardhat compile' first.`
    );
  }

  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  return {
    abi: artifact.abi,
    bytecode: artifact.bytecode,
  };
}

// ============ 部署函数 / Deployment Functions ============

/**
 * 部署所有合约并返回地址映射
 * Deploy all contracts and return address mapping
 * @param {ethers.Signer} signer 签名者 / Signer
 * @returns {Promise<Object>} 合约地址映射 / Contract address mapping
 */
async function deployAll(signer) {
  const contracts = {
    CarbonCreditManager: null,
    DataCirculationRegistry: null,
    AuditCompliance: null,
    DIDManager: null,
    AuditLog: null,
  };

  console.log("\n━━━ 开始部署 / Starting Deployment ━━━\n");

  for (const [name] of Object.entries(contracts)) {
    console.log(`  📄 Deploying ${name}...`);
    const { abi, bytecode } = loadContract(name);
    const factory = new ethers.ContractFactory(abi, bytecode, signer);
    const instance = await factory.deploy();
    await instance.waitForDeployment();
    const addr = await instance.getAddress();
    contracts[name] = addr;
    console.log(`     ✅ ${name} → ${addr}`);
  }

  console.log("\n  ✅ All 5 contracts deployed successfully!");
  return contracts;
}

/**
 * 将合约地址保存到配置文件
 * Save contract addresses to a configuration file
 * @param {Object} addresses 合约地址映射 / Contract address mapping
 * @param {string} network 网络名称 / Network name
 */
function saveAddresses(addresses, network) {
  const configDir = path.join(__dirname, "..", "deployments");
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }

  const configPath = path.join(configDir, `${network}.json`);
  const config = {
    network,
    chainId: NETWORKS[network].chainId,
    deployedAt: new Date().toISOString(),
    addresses,
  };

  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  console.log(`\n  📁 Addresses saved to: ${configPath}`);
}

/**
 * 验证合约 (Etherscan)
 * Verify contracts on Etherscan (for testnet/mainnet)
 * @param {Object} addresses 合约地址映射 / Contract address mapping
 * @param {string} network 网络名称 / Network name
 */
async function verifyContracts(addresses, network) {
  const netCfg = NETWORKS[network];
  if (!netCfg.etherscanApiKey) {
    console.log("  ⚠️  No Etherscan API key configured — skipping verification");
    return;
  }

  console.log("\n  🔍 Verifying contracts on Etherscan...");
  for (const [name, addr] of Object.entries(addresses)) {
    console.log(`     Verifying ${name} at ${addr}...`);
    try {
      // 这里需要用到 hardhat-etherscan 插件
      // Requires hardhat-etherscan plugin
      await hre.run("verify:verify", {
        address: addr,
        constructorArguments: [],
      });
      console.log(`     ✅ ${name} verified`);
    } catch (err) {
      console.warn(`     ⚠️  ${name} verification failed: ${err.message}`);
    }
  }
}

// ============ 主入口 / Main Entry ============

async function main() {
  // 解析命令行参数 / Parse CLI args
  const network = process.argv[2] || "hardhat";
  const netCfg = NETWORKS[network];

  if (!netCfg) {
    console.error(`❌ Unknown network: ${network}`);
    console.error(`   Available: ${Object.keys(NETWORKS).join(", ")}`);
    process.exit(1);
  }

  console.log("=".repeat(60));
  console.log(`  🌐 Multi-Chain Deployment`);
  console.log(`  Network: ${netCfg.name} (chainId: ${netCfg.chainId})`);
  console.log(`  RPC: ${netCfg.rpc}`);
  console.log("=".repeat(60));

  // 创建 provider 和 signer
  // Create provider and signer
  const provider = new ethers.JsonRpcProvider(netCfg.rpc);

  let signer;
  if (network === "hardhat") {
    // Hardhat 模式: 通过 hre.ethers 获取 signer
    // Hardhat mode: get signer via hre.ethers
    const hre = require("hardhat");
    signer = await hre.ethers.getSigner();
    console.log(`\n  👤 Signer: ${await signer.getAddress()} (from Hardhat)`);
  } else if (netCfg.privateKey) {
    // 本地节点或测试网: 使用私钥创建 wallet
    // Local node or testnet: create wallet from private key
    signer = new ethers.Wallet(netCfg.privateKey, provider);
    console.log(`\n  👤 Signer: ${signer.address} (from private key)`);
  } else {
    throw new Error(`No private key configured for network: ${network}`);
  }

  // 检查余额 / Check balance
  const balance = await provider.getBalance(await signer.getAddress());
  console.log(`  💰 Balance: ${ethers.formatEther(balance)} ETH`);

  if (balance === 0n) {
    throw new Error("Insufficient balance — cannot deploy");
  }

  // 检查链 ID 是否匹配 / Verify chain ID
  const actualChainId = (await provider.getNetwork()).chainId;
  if (Number(actualChainId) !== netCfg.chainId) {
    console.warn(`  ⚠️  Chain ID mismatch: expected ${netCfg.chainId}, got ${actualChainId}`);
  } else {
    console.log(`  🔗 Chain ID: ${actualChainId} ✅`);
  }

  // 部署 / Deploy
  const addresses = await deployAll(signer);

  // 保存地址 / Save addresses
  saveAddresses(addresses, network);

  // 可选: 验证合约 / Optional: verify contracts
  if (network === "sepolia" || network === "mainnet") {
    await verifyContracts(addresses, network);
  }

  // 输出合约地址摘要 / Print address summary
  console.log("\n" + "=".repeat(60));
  console.log("  📋 Deployment Summary");
  console.log("=".repeat(60));
  console.log(`  Network:     ${netCfg.name}`);
  console.log(`  Chain ID:    ${netCfg.chainId}`);
  console.log(`  Deployer:    ${await signer.getAddress()}`);
  console.log(`  Balance:     ${ethers.formatEther(balance)} ETH\n`);
  for (const [name, addr] of Object.entries(addresses)) {
    console.log(`  ${name.padEnd(25)} ${addr}`);
  }
  console.log("\n" + "=".repeat(60) + "\n");

  // 输出可以粘贴到 demo 脚本的常量
  console.log("  📝 Copy these addresses into demo scripts:");
  for (const [name, addr] of Object.entries(addresses)) {
    const varName = name.replace(/([A-Z])/g, "_$1").toUpperCase();
    console.log(`    const ${varName}_ADDR = "${addr}";`);
  }
  console.log("");
}

main().catch((err) => {
  console.error(`\n❌ Deployment failed: ${err.message}`);
  process.exit(1);
});

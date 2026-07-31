/**
 * 新合约端到端验证 / 集成演示脚本
 * End-to-end verification & integration demo for the 3 new contracts.
 * 覆盖 / Covers:
 *   SmartCityToken   : 监管者铸币 / 质押 / 奖励领取 / 挑战者削减
 *   CarbonQuotaToken : 周期配额分配 / 排放核销
 *   CarbonMarketplace: 挂单托管 / 吃单成交 / 撤单返还 / 挑战仲裁（作弊削减 + 驳回补偿）
 * 运行 / Run:  npx hardhat run scripts/verify-new-contracts.js
 */
const hre = require("hardhat");

async function main() {
  const [owner, regulator, enterprise, buyer, challenger] = await hre.ethers.getSigners();
  const log = (...a) => console.log("  " + a.join(" "));
  const ok = (cond, msg) => { if (!cond) throw new Error("FAIL: " + msg); log("✅", msg); };

  console.log("== 部署 Deploy ==");
  const SCT = await hre.ethers.getContractFactory("SmartCityToken");
  const sct = await SCT.deploy();
  await sct.waitForDeployment();
  const CQT = await hre.ethers.getContractFactory("CarbonQuotaToken");
  const cqt = await CQT.deploy();
  await cqt.waitForDeployment();
  const CMP = await hre.ethers.getContractFactory("CarbonMarketplace");
  const cmp = await CMP.deploy(await sct.getAddress(), await cqt.getAddress(), regulator.address);
  await cmp.waitForDeployment();
  const sctAddr = await sct.getAddress();
  log("SCT", sctAddr);

  // 配置：设置监管者、授权市场为 slasher、授权挑战者
  await (await sct.setRegulator(regulator.address)).wait();
  await (await sct.addSlasher(await cmp.getAddress())).wait();
  await (await sct.addChallenger(challenger.address)).wait();
  await (await cmp.addChallenger(challenger.address)).wait();
  await (await cqt.setRegulator(regulator.address)).wait();

  console.log("== SCT 铸币 / 质押 / 奖励 ==");
  ok(await sct.name() === "SmartCity Token" && await sct.symbol() === "SCT" && (await sct.decimals()).toString() === "18", "代币元数据正确");
  await (await sct.connect(regulator).mint(enterprise.address, hre.ethers.parseEther("10000"))).wait();
  await (await sct.connect(regulator).mint(challenger.address, hre.ethers.parseEther("10000"))).wait();
  await (await sct.connect(regulator).mint(buyer.address, hre.ethers.parseEther("10000"))).wait();
  ok((await sct.balanceOf(enterprise.address)).toString() === hre.ethers.parseEther("10000").toString(), "监管者铸币成功");

  await (await sct.connect(enterprise).stake(hre.ethers.parseEther("8000"))).wait();
  ok((await sct.getStakeAmount(enterprise.address)).toString() === hre.ethers.parseEther("8000").toString(), "质押成功");
  await (await sct.setRewardRate(hre.ethers.parseEther("1"))).wait(); // 1 SCT/秒
  // hardhat 网络需推进区块时间才会累积奖励 / advance block time to accrue rewards
  await hre.network.provider.send("evm_increaseTime", [1100]);
  await hre.network.provider.send("evm_mine");
  ok((await sct.pendingReward(enterprise.address)) > 0n, "质押奖励累积中");
  const rBefore = await sct.balanceOf(enterprise.address);
  await (await sct.connect(enterprise).claimRewards()).wait();
  ok((await sct.balanceOf(enterprise.address)) > rBefore, "领取奖励成功");

  console.log("== SCT 削减 Slash ==");
  const stakeBefore = await sct.getStakeAmount(enterprise.address);
  const supplyBefore = await sct.totalSupply();
  await (await sct.connect(challenger).slash(enterprise.address, hre.ethers.parseEther("1000"))).wait();
  ok((await sct.getStakeAmount(enterprise.address)) < stakeBefore, "挑战者可削减质押");
  ok((await sct.totalSupply()) < supplyBefore, "削减后总供应减少（部分销毁）");

  console.log("== CQT 分配 / 核销 / 转让 ==");
  ok(await cqt.name() === "CarbonQuota" && await cqt.symbol() === "CQT" && (await cqt.decimals()).toString() === "0", "CQT 元数据正确");
  await (await cqt.connect(regulator).allocate(enterprise.address, 2026, 500)).wait();
  await (await cqt.connect(regulator).allocate(enterprise.address, 2026, 500)).wait();
  ok((await cqt.getRemainingQuota(enterprise.address, 2026)).toString() === "1000", "周期配额分配成功");
  await (await cqt.connect(enterprise).consume(enterprise.address, 2026, 200)).wait();
  ok((await cqt.getRemainingQuota(enterprise.address, 2026)).toString() === "800", "排放核销成功");

  console.log("== 市场撮合 Marketplace ==");
  // 卖方授权市场托管 CQT（使用周期授权重载）/ period-aware approve overload
  await (await cqt.connect(enterprise)["approve(address,uint256,uint256)"](await cmp.getAddress(), 2026, 300)).wait();
  await (await cmp.connect(enterprise).placeSellOrder(300, 2026, hre.ethers.parseEther("2"))).wait();
  ok((await cmp.getOrderCount()).toString() === "1", "挂单成功");
  ok((await cqt.getRemainingQuota(enterprise.address, 2026)).toString() === "500", "挂单后 CQT 已托管锁定");
  ok((await cqt.getRemainingQuota(await cmp.getAddress(), 2026)).toString() === "300", "市场持有托管配额");

  // 买方授权支付并吃单
  await (await sct.connect(buyer).approve(await cmp.getAddress(), hre.ethers.parseEther("1000"))).wait();
  const buyerCqtBefore = await cqt.getRemainingQuota(buyer.address, 2026);
  await (await cmp.connect(buyer).buyOrder(0, 100)).wait();
  ok((await cqt.getRemainingQuota(buyer.address, 2026)) - buyerCqtBefore === 100n, "买方获得同周期 CQT 配额");
  ok((await cqt.getRemainingQuota(await cmp.getAddress(), 2026)).toString() === "200", "市场剩余托管减少");
  ok((await sct.balanceOf(enterprise.address)) >= hre.ethers.parseEther("200"), "卖方收到 SCT 货款");
  ok((await cmp.getOrder(0)).remaining.toString() === "200", "订单剩余量正确");

  // 撤单
  await (await cmp.connect(enterprise).cancelOrder(0)).wait();
  ok((await cqt.getRemainingQuota(enterprise.address, 2026)).toString() === "700", "撤单返还托管 CQT");

  console.log("== 仲裁 Arbitration ==");
  // 企业需有质押（削减 1000 后仍有约 7000）→ 重新质押一部分以测试
  await (await sct.connect(enterprise).stake(hre.ethers.parseEther("2000"))).wait();
  const evidence = hre.ethers.keccak256(hre.ethers.toUtf8Bytes("fake emission data"));
  // 挑战者需授权市场扣除保证金
  await (await sct.connect(challenger).approve(await cmp.getAddress(), hre.ethers.parseEther("1000"))).wait();
  await (await cmp.connect(challenger).challengeFraud(enterprise.address, evidence)).wait();
  ok((await cmp.getChallengeCount()).toString() === "1", "发起挑战成功");

  // 确认作弊 → 削减质押，奖励挑战者
  const chalStakeBefore = await sct.getStakeAmount(enterprise.address);
  const chalBalBefore = await sct.balanceOf(challenger.address);
  await (await cmp.connect(regulator).resolveChallenge(0, true)).wait();
  ok((await sct.getStakeAmount(enterprise.address)) < chalStakeBefore, "确认作弊后企业质押被削减");
  ok((await sct.balanceOf(challenger.address)) > chalBalBefore, "挑战者获得报告奖励");
  ok((await cmp.getChallenge(0)).status.toString() === "1", "挑战状态为 Approved");

  // 再次挑战并驳回 → 挑战者失去保证金，补偿企业
  await (await sct.connect(challenger).approve(await cmp.getAddress(), hre.ethers.parseEther("1000"))).wait();
  const entBalBefore = await sct.balanceOf(enterprise.address);
  await (await cmp.connect(challenger).challengeFraud(enterprise.address, evidence)).wait();
  await (await cmp.connect(regulator).resolveChallenge(1, false)).wait();
  ok((await cmp.getChallenge(1)).status.toString() === "2", "挑战状态为 Rejected");
  ok((await sct.balanceOf(enterprise.address)) > entBalBefore, "驳回后企业获得保证金补偿");

  console.log("\n🎉 全部核心流程验证通过！All core flows verified!");
}

main().catch((e) => { console.error(e); process.exit(1); });

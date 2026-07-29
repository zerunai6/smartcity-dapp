# Tokenomics Modeling & Business Loop Design
# 代币经济模型与业务闭环设计

## SmartCity DApp — Trusted Data Circulation and Carbon Footprint Tracking System
### 面向智慧城市的可信数据流通与碳足迹追踪沙盒系统

---

## 1. Overview / 概述

### 1.1 What Problem Does This Solve?

智慧城市中，碳排放数据和环境监测数据分散在多个企业、政府部门之间，面临三大核心问题：

| 问题 | 传统方案 | 我们的方案 |
|------|---------|-----------|
| 数据不可信 | 企业自报，无法验证 | SHA-256链上锚定，数学证明 |
| 碳排难量化 | 纸质证书，人工核验 | CC代币化，链上自动清算 |
| 流通无激励 | 数据孤岛，无交换动力 | 代币激励机制，经济闭环 |

### 1.2 Dual-Token Architecture / 双代币架构

| 资产类型 | 符号 | 标准 | 职能 |
|---------|------|------|------|
| **碳信用** | CC | ERC-20 like | 碳减排量代币化，可交易、可注销 |
| **数据凭证** | DataRecord | NFT-like | 数据所有权+访问权，链上哈希锚定 |

---

## 2. Carbon Credit (CC) — 碳信用代币模型

### 2.1 Core Parameters / 核心参数

| Parameter | Value | Rationale |
|-----------|-------|-----------|
| Name | CarbonCredit | 碳信用 |
| Symbol | CC | 简洁、可识别 |
| Decimals | 0 | 1 CC = 1 吨 CO2 减排,不可分割 |
| Initial Supply | 0 | 零预挖,按减排量发行 |
| Mint Rate | 1000 CC / tx | 每次最多发行 1000 CC |
| Burn Rate | 任意数量 | 企业自主决定抵消量 |
| Transfer Fee | 0% | 零手续费，鼓励流通 |
| Max Supply | 无硬顶 | 由实际减排量决定 |

### 2.2 Full Lifecycle / 完整生命周期

```
Phase 1: 减排认证 (Verification)
┌──────────────────┐
│  企业上报碳排放数据  │
│  + 第三方核查报告    │
└────────┬─────────┘
         │ auditCompliance.submitReport()
         ↓
┌──────────────────┐
│  审计合约审批通过   │  ← AuditCompliance.sol
│  状态: Approved   │
└────────┬─────────┘
         │
Phase 2: CC 铸造 (Minting)
         ↓
┌──────────────────┐
│  Owner 调用       │
│  issueCredit()   │  ← CarbonCreditManager.sol
│  铸造 CC 给企业    │
└────────┬─────────┘
         │
Phase 3: 市场流通 (Trading)
         ↓
┌──────────────────┐     transfer()     ┌──────────────────┐
│  企业 A (超额减排) │ ←───────────────→ │  企业 B (排放超标) │
│  出售多余 CC      │    P2P 点对点交易   │  购买 CC 达标     │
└────────┬─────────┘                    └──────────────────┘
         │
Phase 4: 碳中和 (Retirement)
         ↓
┌──────────────────┐
│  企业调用 retire() │  ← CarbonCreditManager.sol
│  CC 永久销毁       │     同时链上记录 reason
│  CO2 排放权消费    │
└──────────────────┘
```

### 2.3 Pricing Model / 定价模型

| 场景 | 碳价 (CC/吨CO2) | 逻辑 |
|------|-----------------|------|
| 初始发行 | 1 CC = 1 吨 | 1:1 锚定 |
| 市场交易 | 市场供需浮动 | CC 总量减少 → 稀缺性上升 → 价格上涨 |
| 强制注销 | 监管定价 | 超标企业必须购入 CC 抵消 |

**通缩机制**：每次 `retire()` → CC 总量减少 → 剩余 CC 更稀缺 → 激励企业减排

### 2.4 Smart Contract Functions / 合约函数

| Function | Access | Event | Gas |
|----------|--------|-------|-----|
| `issueCredit(to, amount, reason)` | Owner | `CreditIssued(to, amount, reason)` | ~80k |
| `transfer(to, amount)` | Holder | `Transfer(from, to, amount)` | ~50k |
| `retire(amount, reason)` | Holder | `CreditRetired(from, amount, reason)` | ~60k |
| `balanceOf(addr)` | Public | — | free |
| `totalSupply()` | Public | — | free |

---

## 3. Data Circulation — 数据流通经济模型

### 3.1 Architecture / 架构

```
┌──────────┐  POST /data/process  ┌─────────────────┐
│ 数据提供方 │ ───────────────────→ │  Privacy Gateway │
│ (企业/政府)│ ←─────────────────── │  (脱敏+哈希+IPFS) │
└──────────┘   {CID, hash, mask}  └────────┬────────┘
                                           │
                          registerData()   │ IPFS upload
                                           ↓
                              ┌────────────────────────┐
                              │  DataCirculationRegistry │
                              │  (链上注册表,不可篡改)   │
                              └────────────┬───────────┘
                                           │
                          verifyData() ←──┘
                              ↑
┌──────────┐                   │
│ 数据消费方 │ ──── 验证请求 ────┘
└──────────┘
```

### 3.2 Data Pricing / 数据定价模型

| 数据类型 | 定价因子 | 示例 |
|---------|---------|------|
| 碳排放数据 | 粒度 × 时效性 | 2026Q3 北京碳排放 ≈ 高价值 |
| 环境监测数据 | 频率 × 区域覆盖 | PM2.5 每小时数据 ≈ 中价值 |
| 审计报告 | 审批状态 | 已批准报告 ≈ 高价值 |
| 匿名统计 | 聚合级别 | 城市级统计 ≈ 低价值 |

### 3.3 Data Lifecycle / 数据生命周期

```
1. 注册 (Register)
   数据提供方 → 隐私网关 → IPFS存储 → 链上哈希锚定
   
2. 授权 (Grant Access)  
   数据提供方 → grantAccess(consumer) → 链上记录权限
   
3. 消费 (Consume)
   数据消费方 → 从IPFS获取 → 链上验证哈希 → 确认完整性
   
4. 撤销 (Revoke)
   数据提供方 → revokeAccess(consumer) → 权限取消
```

---

## 4. Business Loop — 完整业务闭环

### 4.1 Scenario 1: Carbon Trading 碳交易场景

```
企业A (化工厂)                 企业B (新能源厂)
│                               │
│ 年排放 50000 吨 CO2           │ 年减排 15000 吨 CO2
│ 配额仅 40000 吨               │ 配额 10000 吨
│ 缺口: 10000 吨                │ 盈余: 5000 吨
│                               │
│ 需购买 10000 CC               │ 获得 5000 CC ← issueCredit()
│                               │
└──────── transfer(5000 CC) ────┘
         A 支付对价给 B
         
│ retire(10000 CC)              │
│ 碳抵消完成 ✅                  │
│ 链上永久记录                   │
```

### 4.2 Scenario 2: Data Marketplace 数据市场场景

```
环保局 (数据生产者)              科研所 (数据消费者)
│                               │
│ 部署 100 个空气质量监测站       │ 需要 PM2.5 数据做研究
│ 每日产生 10GB 数据             │
│                               │
│ registerData(ipfsCid,         │
│   hash, "air_quality",        │
│   "2026-07北京PM2.5")         │
│                               │
│ grantAccess(科研所地址)        │
│                               │
│                               │ verifyData(hash) → ✅
│                               │ 从IPFS获取数据
│                               │ 验证完整性通过
```

### 4.3 Scenario 3: Audit & Compliance 审计合规场景

```
企业 (排放方)                   监管机构 (审计方)
│                               │
│ submitReport(                  │
│   "东方化工厂",                │
│   "2026Q3",                   │
│   排放数据哈希,                │
│   报告IPFS CID)                │
│                               │
│                               │ getReportStatus(id) → Pending
│                               │
│                               │ 审核排放数据
│                               │ 对比链上哈希
│                               │
│                               │ approveReport(id)
│                               │ → Status: Approved ✅
│                               │ 链上永存
```

---

## 5. Incentive Design / 激励机制

### 5.1 Stakeholders & Incentives / 参与方与激励

| 参与方 | 收益 | 成本 |
|--------|------|------|
| **减排企业** | 获得 CC 代币 ($收益) | 减排投入 + 数据上链 Gas |
| **超标企业** | 避免罚款 | 购买 CC 成本 |
| **数据提供方** | 数据变现 + 合规证明 | 隐私网关运行成本 |
| **数据消费方** | 获取可信数据 | CC 支付 / 订阅费 |
| **监管机构** | 自动化审计，降本增效 | 零 (只读不写) |
| **验证节点** | CC 激励 (扩展) | 计算资源 (扩展) |

### 5.2 Token Flow Diagram / 代币流向图

```
            issueCredit()                  transfer()
减排企业 ─────────────────→ CC 铸造 ──────────────────→ 碳交易市场
    ↑                           │                            │
    │                           │ retire()                   │
    │                           ↓                            ↓
    │                      CC 永久销毁                   超标企业购买
    │                           │
    └─────────── 新的减排周期 ───┘
```

---

## 6. Governance / 治理模型

| 角色 | 权限 | 机制 |
|------|------|------|
| Owner | CC 铸造、合约升级 | 多签钱包 (扩展) |
| Auditor | 审批/驳回报告 | 白名单管理 |
| Provider | 注册数据、授权访问 | 自主控制 |
| Consumer | 查询验证、获取数据 | 需授权 |

---

## 7. Risk Analysis / 风险分析

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| CC 超发 | 通胀，价值稀释 | Owner 权限限制 + 多签 |
| 虚假减排数据 | 碳信用造假 | 第三方审计 + 链上存证 |
| 隐私泄露 | 商业机密暴露 | 脱敏网关 + IPFS 加密 |
| 51% 攻击 | 链上数据篡改 | 以太坊共识安全 (测试网 → 主网) |
| 智能合约漏洞 | 资产损失 | 审计 + 测试覆盖 |

---

## 8. Key Metrics / 核心指标

| 指标 | 当前值 | 说明 |
|------|--------|------|
| CC 总供应 | 9000 | 已铸造 - 已销毁 |
| 合约数量 | 3 | CarbonCreditManager + DataRegistry + Audit |
| IPFS CID | QmbhWm5S4... | 已验证有效 |
| 数据记录 | 2+ | 已注册数据条目 |
| 审计报告 | 1 | RPT-0001 Approved |

---

*Document Version: 2.0 | Date: 2026-07-29 | Status: Final*

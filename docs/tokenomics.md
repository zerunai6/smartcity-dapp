# Tokenomics Modeling & Business Loop Design
# 代币经济模型与业务闭环设计

## SmartCity DApp — Trusted Data Circulation and Carbon Footprint Tracking System

---

## 1. Overview / 概述

SmartCity DApp is a dual-tokenomics ecosystem built on Ethereum-compatible blockchain, consisting of:

| Component | Token | Standard | Purpose |
|-----------|-------|----------|---------|
| Carbon Credit | CC | ERC-20 like | Carbon emission offset & trading |
| Data Fingerprint | Hash (on-chain) | SHA-256 | Data integrity & provenance |

---

## 2. Carbon Credit (CC) Token Model
### 碳信用代币模型

### 2.1 Token Parameters

| Parameter | Value | Description |
|-----------|-------|-------------|
| Token Name | CarbonCredit | 碳信用 |
| Symbol | CC | 信用单位 |
| Decimals | 0 | 不可分割 (整数) |
| Initial Supply | 0 | 初始零供应 |
| Mint Authority | Contract Owner | 合约部署者 |
| Burn Mechanism | `retire()` | 注销/销毁 |

### 2.2 Lifecycle / 生命周期

```
┌─────────────┐     issueCredit()     ┌─────────────────┐
│  CO2 减排   │ ────────────────────→ │  CC Minted      │
│  验证机构   │                       │  (to emitter)   │
└─────────────┘                       └────────┬────────┘
                                               │
                              transfer() ←─────┤
                                               ↓
                                        ┌─────────────────┐
                                        │  CC 在账户间流转  │
                                        └────────┬────────┘
                                                 │
                                    retire() ←───┤
                                                 ↓
                                        ┌─────────────────┐
                                        │  CC 永久销毁     │
                                        │  (链上记录)      │
                                        └─────────────────┘
```

### 2.3 Key Functions

| Function | Access | Gas Cost (est.) | Description |
|----------|--------|-----------------|-------------|
| `issueCredit(to, amount, reason)` | Owner only | ~80,000 | Mint new CC tokens |
| `transfer(to, amount)` | Any holder | ~50,000 | Transfer CC between accounts |
| `retire(amount, reason)` | Any holder | ~60,000 | Burn CC to offset carbon |
| `balanceOf(addr)` | Public view | Free | Query CC balance |
| `totalSupply()` | Public view | Free | Query total CC minted |

### 2.4 Economic Incentives / 经济激励

1. **碳减排奖励**: 企业完成碳减排 → 获得 CC 代币
2. **碳交易市场**: 超额减排企业可将 CC 转让给未达标企业
3. **碳中和注销**: 企业使用 CC 注销碳排放 → 代币销毁 → 总量减少 → 稀缺性增加
4. **合规压力**: 监管审计 → 企业必须提交报告 → 链上存证 → 不可篡改

---

## 3. Data Circulation Model / 数据流通模型

### 3.1 Architecture / 架构

```
┌──────────┐   POST /data/process   ┌─────────────────┐   upload   ┌──────────┐
│  DApp    │ ──────────────────────→ │ Privacy Gateway │ ─────────→ │  IPFS    │
│ Frontend │ ←────────────────────── │   (port 9000)   │ ←───────── │  (Kubo)  │
└────┬─────┘    {data_hash, CID}     └────────┬────────┘   CID      └──────────┘
     │                                        │
     │ registerData(CID, hash)                │ SHA-256
     ↓                                        ↓
┌──────────────────────────────────────────────────────┐
│              Blockchain (Hardhat)                     │
│  DataCirculationRegistry: 存储 CID + 哈希 + 元数据    │
└──────────────────────────────────────────────────────┘
```

### 3.2 Data Flow / 数据流转

1. **数据提交**: 前端 → 隐私网关 → SHA-256 哈希 + 脱敏 → IPFS 存储原始数据
2. **链上锚定**: 隐私网关返回 (CID, data_hash) → 前端调用 `registerData()` → 上链
3. **数据验证**: 前端 → 隐私网关计算哈希 → 链上 `verifyData()` 比对
4. **防篡改**: 原始数据在 IPFS 中改变 → 哈希变化 → 链上验证失败

### 3.3 Privacy Guarantees / 隐私保障

| 机制 | 说明 |
|------|------|
| 数据脱敏 | 隐私网关在链路层自动脱敏，仅保留首尾 20% |
| Hash Commitment | 使用 salt 加盐生成承诺，零知识风格 |
| 原始数据不上链 | 仅 SHA-256 哈希存储在链上 |
| IPFS 去中心化 | 数据分散存储，无单点故障 |

---

## 4. Audit Compliance Model / 审计合规模型

### 4.1 Report Lifecycle

```
提交报告 → 待审核 → 通过/驳回 → 链上存证
```

| Status | Code | Description |
|--------|------|-------------|
| Pending | 0 | 等待审核 |
| Approved | 1 | 审核通过 |
| Rejected | 2 | 审核驳回 |

### 4.2 Key Functions

| Function | Access | Description |
|----------|--------|-------------|
| `submitReport(orgName, period, dataHash, ipfsCid)` | Any | 提交审计报告 |
| `approveReport(reportId)` | Auditor | 批准报告 |
| `rejectReport(reportId, reason)` | Auditor | 驳回报告 |
| `getReportStatus(reportId)` | Public | 查询状态 |

---

## 5. Business Loop Summary / 业务闭环总结

```mermaid
graph TD
    A[企业碳排放数据] -->|隐私网关处理| B[IPFS 存储 + 链上哈希]
    B -->|CC 铸造| C[碳信用发行]
    C -->|市场交易| D[CC 转让]
    D -->|碳中和| E[CC 销毁]
    B -->|审计| F[合规报告上链]
    F -->|通过| G[监管确认]
    E -->|记录| H[链上永久存证]
    G -->|记录| H
```

### 5.1 Value Proposition / 价值主张

1. **企业**: 碳信用经济激励 + 合规证明不可篡改
2. **监管**: 链上审计追溯 + 哈希防伪
3. **公众**: 公开可验证 + 隐私数据受保护
4. **生态**: 代币通缩机制 + 数据流通激励

---

## 6. Token Supply Dynamics / 供应动态

| Phase | CC Supply | Description |
|-------|-----------|-------------|
| Genesis | 0 | 初始零供应 |
| Growth | Mint on demand | 按碳减排量发行 |
| Maturity | Mint rate slows | 减排难度增加，发行减缓 |
| Equilibrium | Burn ≈ Mint | 注销量等于发行量 |

---

*Document Version: 1.0 | Date: 2026-07-29*

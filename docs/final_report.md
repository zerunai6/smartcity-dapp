# SmartCity DApp — Final Report / 最终报告

## Trusted Data Circulation and Carbon Footprint Tracking Sandbox System for Smart Cities
## 面向智慧城市的可信数据流通与碳足迹追踪沙盒系统

---

**Project Sponsor / 指导教师**: Rui ZHAO  
**Team Size / 团队规模**: 3-5 members  
**Date / 日期**: 2026-07-29  
**Version / 版本**: 1.0

---

## Abstract / 摘要

### English

This project designs and implements a decentralized trusted data transaction and circulation platform for multi-party collaboration in smart cities. By combining blockchain technology (Solidity smart contracts on Ethereum-compatible chain) with privacy computing concepts (off-chain privacy gateway with SHA-256 commitments), the system enables sensitive enterprise data to remain off-chain while achieving public verifiability of core processes. The platform integrates carbon credit tokenomics, IPFS-based decentralized storage, and wallet-based DApp interaction, providing an innovative paradigm for data governance in smart cities.

### 中文

本项目设计并实现了一个面向智慧城市多方协作的去中心化可信数据交易与流通平台。通过将区块链技术（基于以太坊兼容链的 Solidity 智能合约）与隐私计算概念（链下隐私网关 + SHA-256 承诺）相结合，系统实现了敏感企业数据链下存储、核心流程公开可验证。平台集成了碳信用代币经济、基于 IPFS 的去中心化存储和钱包驱动的 DApp 交互，为智慧城市数据治理提供了创新范式。

---

## 1. Introduction / 引言

### 1.1 Background / 背景

Smart cities generate vast amounts of data across multiple stakeholders — government agencies, enterprises, environmental monitors, and citizens. Traditional centralized data management faces challenges:

1. **Data Silos / 数据孤岛**: Data isolated within organizations, hindering collaboration
2. **Trust Deficit / 信任缺失**: No verifiable proof of data integrity and provenance
3. **Privacy Risks / 隐私风险**: Sensitive business data exposed during sharing
4. **Carbon Tracking / 碳追踪**: No transparent mechanism for carbon credit lifecycle

Blockchain technology offers a trustless, immutable, and transparent infrastructure to address these challenges.

### 1.2 Objectives / 目标

| Objective | Description |
|-----------|-------------|
| Carbon Credit Tokenization | ERC-20-like CC token: mint, transfer, retire |
| Trusted Data Circulation | IPFS storage + SHA-256 on-chain anchoring |
| Privacy Preservation | Off-chain gateway with data masking and hash commitments |
| Audit Compliance | On-chain report submission and verification |
| User-Friendly DApp | React frontend with MetaMask wallet integration |

---

## 2. System Architecture / 系统架构

### 2.1 Architecture Diagram / 架构图

```
┌────────────────────────────────────────────────────────────┐
│                    Frontend (React + ethers.js)             │
│                     http://localhost:3000                    │
│                  MetaMask Wallet Integration                │
└──────┬──────────────────────┬──────────────────┬───────────┘
       │                      │                  │
       │ registerData()       │ POST /process    │ submitReport()
       ↓                      ↓                  ↓
┌──────────────┐    ┌─────────────────┐    ┌──────────────┐
│ CarbonCredit │    │ Privacy Gateway │    │ AuditCompl.  │
│   Manager    │    │  (Python HTTP)  │    │   (Solidity) │
│  (Solidity)  │    │   port 9000     │    │              │
└──────────────┘    └────────┬────────┘    └──────────────┘
                             │
                    ┌────────↓────────┐
                    │   IPFS (Kubo)   │
                    │  port 5001/8080 │
                    └─────────────────┘
                             │
       ┌─────────────────────↓─────────────────────┐
       │        Hardhat Local Blockchain           │
       │        Chain ID: 1337 (0x539)             │
       │        RPC: http://127.0.0.1:8545         │
       │   ┌──────────────────────────────────┐   │
       │   │  DataCirculationRegistry         │   │
       │   │  (CID + Hash + Metadata on-chain)│   │
       │   └──────────────────────────────────┘   │
       └──────────────────────────────────────────┘
```

### 2.2 Technology Stack / 技术栈

| Layer | Technology | Version |
|-------|-----------|---------|
| Blockchain | Hardhat (Local Node) | 2.22.19 |
| Smart Contracts | Solidity | 0.8.20 |
| Frontend | React 18 + ethers.js v6 | CDN |
| Privacy Gateway | Python HTTP Server | 3.13 |
| Decentralized Storage | IPFS (Kubo) | 0.32.1 |
| Wallet | MetaMask | Latest |
| Version Control | GitHub | — |

---

## 3. Smart Contracts / 智能合约

### 3.1 CarbonCreditManager.sol

**Purpose**: ERC-20 like carbon credit token with mint/burn/transfer.

**Key Functions**:

```solidity
function issueCredit(address to, uint256 amount, string memory reason) external;
function transfer(address to, uint256 amount) external returns (bool);
function retire(uint256 amount, string memory reason) external returns (bool);
function balanceOf(address account) external view returns (uint256);
function totalSupply() external view returns (uint256);
```

**Design Decisions**:
- Only owner (verified emission agency) can mint CC tokens
- `retire()` burns tokens, permanently reducing supply — creating deflationary pressure
- All operations emit events for off-chain indexing

### 3.2 DataCirculationRegistry.sol

**Purpose**: On-chain data fingerprint registry. Original data in IPFS, SHA-256 hash on chain.

**Key Functions**:

```solidity
function registerData(string ipfsCid, bytes32 dataHash, string dataType, string description) external;
function verifyData(bytes32 dataHash) external view returns (bool, string, address, string);
function recordCount() external view returns (uint256);
```

**Design Decisions**:
- Raw data NEVER stored on-chain — only SHA-256 hash
- IPFS CID provides content-addressable retrieval
- `verifyData()` is a pure view function — zero gas for read

### 3.3 AuditCompliance.sol

**Purpose**: Carbon emission audit report submission, approval/rejection, on-chain evidence.

**Key Functions**:

```solidity
function submitReport(string orgName, string period, bytes32 dataHash, string ipfsCid) external returns (uint256);
function approveReport(uint256 reportId) external;
function rejectReport(uint256 reportId, string memory reason) external;
function getReportStatus(uint256) external view returns (uint8, address, string, uint256);
```

**Status Codes**:
- `0`: Pending
- `1`: Approved
- `2`: Rejected

**Deployed Addresses (Hardhat Local)**:

| Contract | Address |
|----------|---------|
| CarbonCreditManager | `0x5FbDB2315678afecb367f032d93F642f64180aa3` |
| DataCirculationRegistry | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` |
| AuditCompliance | `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0` |

---

## 4. Privacy Gateway / 隐私网关

### 4.1 Design Philosophy / 设计理念

The privacy gateway serves as an off-chain computation layer between the DApp frontend and the blockchain/IPFS. It implements:

1. **Data Masking**: Auto-mask sensitive fields before any external exposure
2. **Hash Commitment**: SHA-256 with random salt for zero-knowledge style verification
3. **IPFS Proxy**: Upload data to IPFS, return CID to frontend
4. **Verification Service**: Compute hash on-demand for data integrity checks

### 4.2 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Health check |
| POST | `/data/process` | Core: process data → IPFS → return CID+hash |
| POST | `/data/verify` | Verify data integrity |
| POST | `/data/encrypt` | Encrypt data (commitment) |
| GET | `/data/list` | List all stored records (masked) |
| GET | `/data/<id>` | Get specific record (masked) |

### 4.3 Privacy Mechanisms / 隐私机制

| Mechanism | Implementation |
|-----------|---------------|
| Data Masking | Partial (keep 20% head/tail) or full masking |
| Hash Commitment | `SHA-256(data || random_salt)` |
| Off-chain Raw Data | Stored in IPFS + local, never on-chain |
| Encryption Simulation | Commitment as encrypted payload |

---

## 5. IPFS Integration / IPFS 集成

### 5.1 Configuration / 配置

| Parameter | Value |
|-----------|-------|
| IPFS Implementation | Kubo (Go-IPFS) v0.32.1 |
| API Endpoint | `http://127.0.0.1:5001/api/v0` |
| Gateway | `http://127.0.0.1:8080/ipfs` |
| Peer ID | `12D3KooWRM1fuCTQVj9CrQxHqvjVXNyVP5HYmEgqb6TRBUxGboCy` |

### 5.2 Data Flow / 数据流

```
1. User submits data → Privacy Gateway
2. Gateway: data → SHA-256 hash + mask
3. Gateway: uploads JSON payload to IPFS → gets CID
4. Gateway: returns {CID, hash} to frontend
5. Frontend: calls registerData(CID, hash) on blockchain
6. Verification: compute hash → compare with on-chain hash
```

### 5.3 Test Result / 测试结果

```
Input: "北京碳排放数据: 2026Q3 减排 15000 吨 CO2"
IPFS CID: QmbhWm5S4UV9cUGEyNFJZGkHGN8J2XTgUcgRWL5DSX9Dz9
Data Hash: 0x6cc8b361a4cc33b0794b8b16227fa73ae3b3f35f6e1933bd039b6b7e4df650db
Gateway URL: http://127.0.0.1:8080/ipfs/QmbhWm5S4UV9cUGEyNFJZGkHGN8J2XTgUcgRWL5DSX9Dz9
Status: ✅ Verified
```

---

## 6. Frontend / 前端

### 6.1 Technology / 技术

- **Framework**: React 18 (CDN, no build step)
- **Blockchain Library**: ethers.js v6 (CDN)
- **Wallet**: MetaMask with auto-network switching
- **Transpilation**: Babel Standalone (in-browser JSX)

### 6.2 Features / 功能

| Tab | Function | Description |
|-----|----------|-------------|
| 📊 Dashboard | Stats overview | CC supply, balance, contract addresses |
| 💰 Carbon Credit | Token operations | Issue 1000 CC, Retire 500 CC |
| 📜 Data Circulation | Privacy gateway + IPFS | Register data, verify integrity |
| 📋 Audit | Compliance | Submit reports (UI ready, contract called) |

### 6.3 Wallet Integration / 钱包集成

The DApp auto-configures MetaMask:
1. Auto-switch to Hardhat network (Chain ID 1337)
2. Request account access
3. Instantiate contract instances with signer

---

## 7. Development & Deployment / 开发与部署

### 7.1 Prerequisites / 环境要求

- Node.js ≥ 18
- Python ≥ 3.10
- MetaMask browser extension
- IPFS (Kubo) ≥ 0.30

### 7.2 Quick Start / 快速启动

```bash
# Terminal 1: Start Hardhat node
npx hardhat node

# Terminal 2: Deploy contracts
npx hardhat run scripts/deploy.js --network localhost

# Terminal 3: Start IPFS daemon
ipfs daemon

# Terminal 4: Start Privacy Gateway
cd privacy_gateway && python gateway.py

# Terminal 5: Serve frontend
cd frontend && python -m http.server 3000
```

Then open `http://localhost:3000` in browser with MetaMask installed.

### 7.3 Accounts (Hardhat) / 测试账户

| Account | Address | Private Key |
|---------|---------|-------------|
| #0 | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `0xac0974...` |
| #1 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | `0x59c6995e...` |
| ... | (20 accounts total, 10000 ETH each) | |

---

## 8. Deliverables Checklist / 交付物清单

| # | Deliverable | Status | File |
|---|-------------|--------|------|
| 1 | Tokenomics Document | ✅ | `docs/tokenomics.md` |
| 2 | Smart Contract Code | ✅ | `contracts/*.sol` |
| 3 | Privacy Gateway | ✅ | `privacy_gateway/gateway.py` |
| 4 | DApp Frontend + Wallet | ✅ | `frontend/index.html` |
| 5 | Bilingual Final Report | ✅ | `docs/final_report.md` |

---

## 9. Future Work / 未来工作

1. **Real ZKP**: Replace SHA-256 commitments with zk-SNARK proofs
2. **Cross-chain**: Bridge CC tokens to mainnet for real trading
3. **IPFS Cluster**: Deploy multi-node IPFS cluster for production reliability
4. **Oracle Integration**: Chainlink for verified carbon emission data feeds
5. **Mobile DApp**: React Native wallet integration

---

## 10. Conclusion / 结论

This project successfully demonstrates a complete blockchain-based trusted data circulation and carbon footprint tracking system. By combining Solidity smart contracts, IPFS decentralized storage, an off-chain privacy gateway, and a React DApp with MetaMask wallet integration, the system achieves the core requirements of:

- ✅ Decentralized trust (blockchain immutability)
- ✅ Privacy preservation (off-chain data, on-chain hash)
- ✅ Carbon credit tokenomics (mint/transfer/burn)
- ✅ Audit compliance (on-chain evidence)
- ✅ User accessibility (wallet-driven DApp)

The system provides a practical and extensible foundation for smart city data governance.

---

*End of Report / 报告完毕*

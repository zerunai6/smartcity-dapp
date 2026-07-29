# SmartCity DApp — Final Report (English)

## Trusted Data Circulation and Carbon Footprint Tracking Sandbox System for Smart Cities

---

**Project Sponsor**: Rui ZHAO  
**Team Size**: 3-5 members  
**Date**: 2026-07-29  
**Version**: 2.0

---

## Abstract

This project designs and implements a decentralized trusted data transaction and circulation platform for multi-party collaboration in smart cities. By combining blockchain technology (Solidity smart contracts on Ethereum-compatible chain) with privacy computing concepts (off-chain privacy gateway with SHA-256 commitments), the system enables sensitive enterprise data to remain off-chain while achieving public verifiability of core processes. The platform integrates carbon credit tokenomics, IPFS-based decentralized storage, and wallet-based DApp interaction.

---

## 1. Introduction

### 1.1 Background

Smart cities generate vast amounts of data across multiple stakeholders — government agencies, enterprises, environmental monitors, and citizens. Traditional centralized data management faces challenges: data silos, trust deficit, privacy risks, and opaque carbon tracking. Blockchain technology offers a trustless, immutable, and transparent infrastructure to address these challenges.

### 1.2 Objectives

| Objective | Description |
|-----------|-------------|
| Carbon Credit Tokenization | ERC-20-like CC token: mint, transfer, retire |
| Trusted Data Circulation | IPFS storage + SHA-256 on-chain anchoring |
| Privacy Preservation | Off-chain gateway with data masking and hash commitments |
| Audit Compliance | On-chain report submission and verification |
| User-Friendly DApp | React frontend with MetaMask wallet integration |

---

## 2. System Architecture

```
Frontend (React + ethers.js) → MetaMask
       ↓
Privacy Gateway (Python, port 9000)
       ↓
IPFS (Kubo, port 5001/8080)
       ↓
Hardhat Blockchain (Chain ID 1337)
       ├── CarbonCreditManager.sol
       ├── DataCirculationRegistry.sol
       └── AuditCompliance.sol
```

### 2.1 Technology Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Blockchain | Hardhat (Local Node) | 2.22.19 |
| Smart Contracts | Solidity | 0.8.20 |
| Frontend | React 18 + ethers.js v6 | CDN |
| Privacy Gateway | Python HTTP Server | 3.13 |
| Decentralized Storage | IPFS (Kubo) | 0.32.1 |
| Wallet | MetaMask | Latest |
| Version Control | GitHub | v2.0 |

---

## 3. Smart Contracts

### 3.1 CarbonCreditManager.sol

ERC-20-like carbon credit token with mint/burn/transfer lifecycle.

**Functions**: `issueCredit()`, `transfer()`, `retire()`, `balanceOf()`, `totalSupply()`

### 3.2 DataCirculationRegistry.sol

On-chain data fingerprint registry. Original data stored in IPFS, only SHA-256 hash on chain.

**Functions**: `registerData()`, `verifyData()`, `recordCount()`

### 3.3 AuditCompliance.sol

Carbon emission audit report submission, approval/rejection, on-chain evidence.

**Functions**: `submitReport()`, `approveReport()`, `rejectReport()`, `getReportStatus()`

---

## 4. Privacy Gateway

Off-chain computation layer between DApp and blockchain/IPFS:

- **Data Masking**: Auto-mask sensitive fields (keep 20% head/tail)
- **Hash Commitment**: SHA-256 with random salt (ZK-style)
- **IPFS Proxy**: Upload data to IPFS, return CID
- **High Concurrency**: Thread-based HTTP server, tested at 100+ concurrent requests

### 4.1 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Health check |
| POST | `/data/process` | Core: process → IPFS → CID+hash |
| POST | `/data/verify` | Verify data integrity |
| POST | `/data/encrypt` | Encrypt data (commitment) |
| GET | `/data/list` | List all records |
| GET | `/data/<id>` | Get specific record |

---

## 5. IPFS Integration

| Parameter | Value |
|-----------|-------|
| Implementation | Kubo (Go-IPFS) v0.32.1 |
| API Endpoint | `http://127.0.0.1:5001/api/v0` |
| Gateway | `http://127.0.0.1:8080/ipfs` |
| Peer ID | `12D3KooWRM1fuCTQVj9CrQxHqvjVXNyVP5HYmEgqb6TRBUxGboCy` |

**Verified CID**: `QmbhWm5S4UV9cUGEyNFJZGkHGN8J2XTgUcgRWL5DSX9Dz9`

---

## 6. Testing

### 6.1 Test Suite: 26 test cases, 100% pass rate

| Contract | Tests | Coverage |
|----------|-------|----------|
| CarbonCreditManager | 10 | Mint, burn, transfer, access control, events |
| DataCirculationRegistry | 7 | Register, verify, tamper detection, duplicate rejection |
| AuditCompliance | 7 | Submit, approve, reject, status, access control |
| Integration (E2E) | 2 | Full carbon trading + data circulation flow |

### 6.2 Key Test: Tamper Detection

```
Original: "减排15000吨CO2" → Hash A
Tampered: "减排100吨CO2"   → Hash B
Chain verify(A) = ✅ | Chain verify(B) = ❌
```

---

## 7. Tokenomics

### 7.1 Dual-Token Architecture

| Asset | Symbol | Standard | Role |
|-------|--------|----------|------|
| Carbon Credit | CC | ERC-20 like | Emission offset & trading |
| Data Fingerprint | Hash | SHA-256 | Data integrity proof |

### 7.2 CC Lifecycle

1. Enterprise submits emission report → Audit approved
2. Owner mints CC → Issued to enterprise
3. CC traded P2P between enterprises
4. CC retired (burned) → Permanent supply reduction

### 7.3 Incentive Design

| Stakeholder | Benefit | Cost |
|-------------|---------|------|
| Reducing Enterprise | Earn CC tokens | Reduction investment |
| Exceeding Enterprise | Avoid penalties | Purchase CC |
| Data Provider | Monetize data + compliance | Gateway ops |
| Regulator | Automated audit | Zero (read-only) |

---

## 8. Business Scenarios

### Scenario 1: Carbon Trading

Enterprise A (chemical plant, 50000t emission, 40000t quota, gap: 10000t) buys 10000 CC from Enterprise B (renewable energy, 8000t emission, 10000t quota + 15000t reduction, surplus: 17000t).

### Scenario 2: Data Marketplace

Environmental Bureau registers PM2.5 monitoring data → IPFS storage → hash on chain. Research institute verifies integrity, consumes data.

### Scenario 3: Audit Compliance

Enterprise submits emission report → Regulator reviews → Approve/Reject → Permanent on-chain record.

---

## 9. Deliverables Checklist

| # | Deliverable | Status | File |
|---|-------------|--------|------|
| 1 | Tokenomics Document | ✅ | `docs/tokenomics.md` |
| 2 | Smart Contract Code | ✅ | `contracts/*.sol` |
| 3 | Privacy Gateway | ✅ | `privacy_gateway/gateway.py` |
| 4 | DApp Frontend + Wallet | ✅ | `frontend/index.html` |
| 5 | Bilingual Final Report | ✅ | `docs/final_report_en.md` + `docs/final_report_zh.md` |
| — | Test Suite (26 cases) | ✅ | `test/all-contracts.test.js` |
| — | Carbon Footprint Demo | ✅ | `demo_carbon_footprint.js` |
| — | Interactive Demo Guide | ✅ | `docs/交互演示手册.md` |

---

## 10. Conclusion

This project successfully demonstrates a complete blockchain-based trusted data circulation and carbon footprint tracking system. By combining Solidity smart contracts, IPFS decentralized storage, an off-chain privacy gateway, and a React DApp with MetaMask wallet integration, the system achieves:

- ✅ Decentralized trust (blockchain immutability)
- ✅ Privacy preservation (off-chain data, on-chain hash)
- ✅ Carbon credit tokenomics (mint/transfer/burn)
- ✅ Audit compliance (on-chain evidence)
- ✅ User accessibility (wallet-driven DApp)
- ✅ Tamper detection (SHA-256 mismatch)
- ✅ High concurrency (100+ req/s privacy gateway)

---

*End of Report*

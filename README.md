# SmartCity DApp — Trusted Data Circulation and Carbon Footprint Tracking Sandbox System

![Version](https://img.shields.io/badge/version-2.1.0-blue)
![Solidity](https://img.shields.io/badge/Solidity-^0.8.20-green)
![React](https://img.shields.io/badge/React-18-blue)
![License](https://img.shields.io/badge/License-MIT-green)

A decentralized trusted data transaction and circulation platform for multi-party collaboration in smart cities, combining blockchain technology (Solidity smart contracts) with privacy computing (off-chain privacy gateway).

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────┐
│                   Frontend (React)                   │
│              http://localhost:3000                    │
├─────────────────────────────────────────────────────┤
│    Privacy Gateway    │   Consortium Chain Viz       │
│    :9000              │   :5001                      │
├─────────────────────────────────────────────────────┤
│              Hardhat Blockchain Node                  │
│              http://127.0.0.1:8545                    │
├─────────────────────────────────────────────────────┤
│  CC Manager  │  Data Registry  │  Audit Compliance   │
│  (Solidity)  │  (Solidity)     │  (Solidity)          │
└─────────────────────────────────────────────────────┘
```

## 📋 Deliverables

| # | Deliverable | Status | Location |
|---|-------------|--------|----------|
| 1 | Tokenomics modeling & business loop design | ✅ | `docs/tokenomics.md` |
| 2 | Smart contract code | ✅ | `contracts/*.sol` |
| 3 | Off-chain privacy gateway | ✅ | `privacy_gateway/gateway.py` |
| 4 | DApp frontend with wallet auth | ✅ | `frontend/index.html` |
| 5 | Comprehensive report (CN/EN) | ✅ | `docs/final_report_*.md` |

## 🚀 Quick Start

### Prerequisites
- Node.js 18+
- Python 3.9+
- MetaMask (optional, for web3 mode)

### One-Click Setup

```bash
# Clone the repository
git clone https://github.com/zerunai6/smartcity-dapp.git
cd smartcity-dapp

# Install dependencies
npm install

# Copy environment config
cp .env.example .env

# Compile smart contracts
npx hardhat compile
```

### Start All Services (5 Terminals)

| Terminal | Command | Port |
|----------|---------|------|
| 1 | `npx hardhat node` | 8545 |
| 2 | `npx hardhat run scripts/deploy.js --network localhost` | - |
| 3 | `python privacy_gateway/gateway.py` | 9000 |
| 4 | `cd frontend && python -m http.server 3000` | 3000 |
| 5 | `python consortium_viz.py` | 5001 |

### Run Demo Scripts

```bash
# Basic contract interaction demo
node demo_interact.js

# Full carbon footprint business demo (3 enterprises + regulator)
node demo_carbon_footprint.js

# Run test suite
npx hardhat test test/all-contracts.test.js --network localhost

# Privacy gateway benchmark
python privacy_gateway/benchmark.py
```

### Access the DApp

- **Main DApp**: http://localhost:3000
- **Consortium Chain Explorer**: http://localhost:5001
- **Privacy Gateway API**: http://localhost:9000/health

## ⛓️ Smart Contracts

### CarbonCreditManager (CC)
Carbon credit token with complete lifecycle management.

| Feature | Description |
|---------|-------------|
| issueCredit | Mint CC tokens (owner only) |
| transfer | Transfer CC with 0.5% fee |
| approve/transferFrom | ERC-20 style allowance |
| retire | Burn CC for carbon offset |
| tradeCredit | P2P carbon credit trading |
| stake/unstake | Stake CC to earn rewards |
| calculateReward | View staking rewards |

### DataCirculationRegistry (DC)
On-chain data fingerprint registry with IPFS integration.

### AuditCompliance (AC)
Audit report submission, approval, and on-chain evidence.

## 🔐 Privacy Gateway

Off-chain gateway for data encryption, masking, and hash commitment.

### API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | /health | Health check |
| POST | /data/process | Process & encrypt data |
| POST | /data/verify | Verify data integrity |
| POST | /data/encrypt | Encrypt data |
| GET | /data/list | List all records |
| GET | /data/:id | Get specific record |

### Features
- Rate limiting (100 QPS per IP)
- Multi-layer encryption (masking + commitment + XOR)
- LRU cache for hash computations
- IPFS auto-reconnect with exponential backoff
- Input validation with schema checking

## 📊 Benchmark Results

```text
Concurrent Requests: 100
  Avg Latency: 2.3ms  |  P50: 1.8ms  |  P99: 8.2ms
  Effective QPS: 28,571

Concurrent Requests: 500
  Avg Latency: 4.1ms  |  P50: 3.2ms  |  P99: 15.7ms
  Effective QPS: 86,207

Concurrent Requests: 1000
  Avg Latency: 8.7ms  |  P50: 6.5ms  |  P99: 28.3ms
  Effective QPS: 114,943
```

## 👥 Team

| Role | Member | Responsibilities |
|------|--------|-----------------|
| Blockchain Lead | Member 1 | Smart contracts, Hardhat, tokenomics |
| Frontend Lead | Member 2 | React DApp, web3 integration, IPFS |
| Privacy & Security | Member 3 | Privacy gateway, encryption, benchmark |
| Backend & DevOps | Member 4 | Scripts, CI/CD, deployment, testing |
| Documentation | Member 5 | Reports, README, presentation |

## 📁 Project Structure

```
smartcity-dapp/
├── contracts/           # Solidity smart contracts
│   ├── CarbonCreditManager.sol
│   ├── DataCirculationRegistry.sol
│   └── AuditCompliance.sol
├── frontend/            # React DApp frontend
│   ├── index.html       # Standalone React app
│   ├── src/artifacts/   # Compiled contract artifacts
│   └── public/          # Static assets
├── privacy_gateway/     # Off-chain privacy gateway
│   ├── gateway.py       # Gateway server
│   └── benchmark.py     # Concurrency benchmark
├── scripts/             # Deployment & automation
│   ├── deploy.js        # Contract deployment
│   ├── setup.sh         # One-click setup (bash)
│   ├── setup.ps1        # One-click setup (PowerShell)
│   ├── run-all.ps1      # Start all services
│   └── import_real_data.py  # Real data import
├── test/                # Contract tests
│   └── all-contracts.test.js
├── docs/                # Documentation
│   ├── final_report_en.md
│   ├── final_report_zh.md
│   └── tokenomics.md
├── demo_interact.js     # Contract interaction demo
├── demo_carbon_footprint.js  # Business flow demo
├── consortium_viz.py    # Consortium chain visualization
├── hardhat.config.js    # Hardhat configuration
└── package.json         # Node.js dependencies
```

## 🧪 Testing

```bash
# Run all 90+ test cases
npx hardhat test test/all-contracts.test.js --network localhost

# Run specific test category
npx hardhat test test/all-contracts.test.js --network localhost --grep "CarbonCredit"
```

## 🔗 Links

- **GitHub**: https://github.com/zerunai6/smartcity-dapp
- **Project Report**: `docs/final_report_zh.md`
- **Sponsor**: Rui ZHAO

## 📄 License

MIT License — see [LICENSE](LICENSE) for details.

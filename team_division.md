# Team Division — 团队分工

## Project: SmartCity DApp
## Sponsor: Rui ZHAO

| Role | Name | Responsibilities | Deliverables |
|------|------|-----------------|--------------|
| **Blockchain Lead** | Alice (Member 1) | Smart contract development (Solidity), Hardhat configuration, tokenomics modeling, contract testing | `contracts/*.sol`, `test/*.test.js`, `docs/tokenomics.md` |
| **Frontend Lead** | Bob (Member 2) | React DApp development, web3 integration (ethers.js), MetaMask wallet, IPFS file upload | `frontend/index.html`, `frontend/src/App.js` |
| **Privacy & Security** | Charlie (Member 3) | Privacy gateway (Python), encryption/decryption, rate limiting, concurrency benchmark | `privacy_gateway/gateway.py`, `privacy_gateway/benchmark.py` |
| **Backend & DevOps** | Diana (Member 4) | Deployment scripts, CI/CD configuration, environment management, testing automation | `scripts/*`, `.github/workflows/*`, `README.md` |
| **Documentation** | Eve (Member 5) | Final report (CN/EN), architecture diagrams, user manual, presentation materials | `docs/final_report_*.md`, `docs/交互演示手册.md` |

## Collaboration Flow

```
Alice (Contracts) ──┐
                    ├──→ Bob (Frontend) ──→ Eve (Docs)
Charlie (Gateway) ──┘         │
                              ↓
                         Diana (DevOps/CI)
```

## Git Branch Strategy

| Branch | Purpose | Maintainer |
|--------|---------|------------|
| `main` | Production-ready code | All |
| `develop` | Integration branch | Diana |
| `feature/smart-contracts` | Contract development | Alice |
| `feature/frontend` | DApp frontend | Bob |
| `feature/privacy-gateway` | Privacy gateway | Charlie |
| `feature/devops` | Scripts & CI | Diana |
| `docs/*` | Documentation | Eve |

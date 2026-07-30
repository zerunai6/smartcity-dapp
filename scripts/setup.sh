#!/bin/bash
# SmartCity DApp — One-click Setup & Deploy
set -e

echo "============================================"
echo "  SmartCity DApp — 一键部署"
echo "============================================"

# 1. Install dependencies
echo "[1/5] Installing Node.js dependencies..."
npm install

# 2. Copy .env if not exists
if [ ! -f .env ]; then
    cp .env.example .env
    echo "[2/5] Created .env from .env.example"
else
    echo "[2/5] .env already exists, skipping"
fi

# 3. Compile contracts
echo "[3/5] Compiling Solidity contracts..."
npx hardhat compile

# 4. Start Hardhat node in background
echo "[4/5] Starting Hardhat node..."
npx hardhat node > /tmp/hardhat.log 2>&1 &
HARDHAT_PID=$!
sleep 3

# 5. Deploy contracts
echo "[5/5] Deploying contracts..."
npx hardhat run scripts/deploy.js --network localhost

echo ""
echo "============================================"
echo "  ✅ 部署完成!"
echo "  Hardhat node PID: $HARDHAT_PID"
echo "  RPC: http://127.0.0.1:8545"
echo "  前端: cd frontend && python -m http.server 3000"
echo "  隐私网关: cd privacy_gateway && python gateway.py"
echo "  联盟链: python consortium_viz.py"
echo "============================================"

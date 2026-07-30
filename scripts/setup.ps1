# SmartCity DApp — One-click Setup & Deploy (PowerShell)
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  SmartCity DApp — 一键部署" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan

# 1. Install dependencies
Write-Host "[1/5] Installing Node.js dependencies..." -ForegroundColor Yellow
npm install

# 2. Copy .env if not exists
if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
    Write-Host "[2/5] Created .env from .env.example" -ForegroundColor Green
} else {
    Write-Host "[2/5] .env already exists, skipping" -ForegroundColor Green
}

# 3. Compile contracts
Write-Host "[3/5] Compiling Solidity contracts..." -ForegroundColor Yellow
npx hardhat compile

# 4. Start services
Write-Host "[4/5] Starting services..." -ForegroundColor Yellow
Write-Host "  Run these in separate terminals:" -ForegroundColor Cyan
Write-Host "  Terminal 1: npx hardhat node" -ForegroundColor White
Write-Host "  Terminal 2: npx hardhat run scripts/deploy.js --network localhost" -ForegroundColor White
Write-Host "  Terminal 3: python privacy_gateway/gateway.py" -ForegroundColor White
Write-Host "  Terminal 4: cd frontend && python -m http.server 3000" -ForegroundColor White
Write-Host "  Terminal 5: python consortium_viz.py" -ForegroundColor White

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  ✅ 配置完成!" -ForegroundColor Green
Write-Host "============================================" -ForegroundColor Cyan

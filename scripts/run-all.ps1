# SmartCity DApp — Start All Services
$rootDir = Split-Path -Parent $PSScriptRoot

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  SmartCity DApp — 启动所有服务" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan

# Start Hardhat node
Write-Host "[1/5] Starting Hardhat node (port 8545)..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit cd '$rootDir'; npx hardhat node"

Start-Sleep 3

# Deploy contracts
Write-Host "[2/5] Deploying contracts..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit cd '$rootDir'; npx hardhat run scripts/deploy.js --network localhost"

Start-Sleep 2

# Start Privacy Gateway
Write-Host "[3/5] Starting Privacy Gateway (port 9000)..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit cd '$rootDir'; python privacy_gateway/gateway.py"

# Start Frontend
Write-Host "[4/5] Starting Frontend (port 3000)..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit cd '$rootDir\frontend'; python -m http.server 3000"

# Start Consortium Viz
Write-Host "[5/5] Starting Consortium Chain Viz (port 5001)..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit cd '$rootDir'; python consortium_viz.py"

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  ✅ 所有服务已启动!" -ForegroundColor Green
Write-Host "  前端: http://localhost:3000" -ForegroundColor White
Write-Host "  隐私网关: http://localhost:9000" -ForegroundColor White
Write-Host "  联盟链: http://localhost:5001" -ForegroundColor White
Write-Host "  Hardhat RPC: http://127.0.0.1:8545" -ForegroundColor White
Write-Host "============================================" -ForegroundColor Cyan

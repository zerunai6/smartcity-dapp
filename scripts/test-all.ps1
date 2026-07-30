# SmartCity DApp — Run All Tests
$rootDir = Split-Path -Parent $PSScriptRoot
cd $rootDir

Write-Host "Running SmartCity DApp test suite..." -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

Write-Host "[1/3] Running Hardhat node for tests..." -ForegroundColor Yellow
# Start Hardhat node for testing
$nodeJob = Start-Job -ScriptBlock { param($d) cd $d; npx hardhat node } -ArgumentList $rootDir
Start-Sleep 5

Write-Host "[2/3] Deploying contracts..." -ForegroundColor Yellow
npx hardhat run scripts/deploy.js --network localhost

Write-Host "[3/3] Running contract tests..." -ForegroundColor Yellow
npx hardhat test test/all-contracts.test.js --network localhost

Stop-Job $nodeJob
Remove-Job $nodeJob

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Tests completed!" -ForegroundColor Green

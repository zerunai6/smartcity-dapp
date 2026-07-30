# Contributing Guide

## Branch Naming
- `feature/<name>` — New features
- `fix/<name>` — Bug fixes
- `docs/<name>` — Documentation
- `refactor/<name>` — Code refactoring

## Commit Message Format
```
<type>: <description>

Types: feat, fix, docs, refactor, test, chore
Example: feat: add carbon credit staking mechanism
```

## PR Process
1. Create feature branch from `develop`
2. Implement changes with tests
3. Run `npx hardhat test` to verify
4. Create PR to `develop` branch
5. Request review from at least 1 team member
6. After approval, merge to `develop`
7. Periodically merge `develop` → `main` for releases

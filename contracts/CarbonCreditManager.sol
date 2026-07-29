// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title CarbonCreditManager
 * @notice 碳信用管理合约 — 发行/交易/销毁碳信用代币
 * @dev 符合文档 Deliverable 2: Smart Contract Code
 */
contract CarbonCreditManager {
    string public name = "CarbonCredit";
    string public symbol = "CC";
    uint8 public decimals = 0;
    uint256 public totalSupply;
    uint256 public totalRetired;

    address public owner;
    
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event CreditIssued(address indexed to, uint256 amount, string reason);
    event CreditRetired(address indexed from, uint256 amount, string reason);
    event CreditTraded(address indexed seller, address indexed buyer, uint256 amount);

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    /**
     * @notice 发行碳信用：企业每减排1吨CO₂ → 获得1 CC
     * @param to 接收地址
     * @param amount 发行数量（对应减排吨数）
     * @param reason 发行原因
     */
    function issueCredit(address to, uint256 amount, string memory reason) external onlyOwner {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit CreditIssued(to, amount, reason);
        emit Transfer(address(0), to, amount);
    }

    /**
     * @notice 转移碳信用
     */
    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "Insufficient balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    /**
     * @notice 授权第三方使用碳信用
     */
    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /**
     * @notice 代理转移
     */
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "Allowance exceeded");
        require(balanceOf[from] >= amount, "Insufficient balance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }

    /**
     * @notice 销毁碳信用以抵消排放（链上永久记录）
     * @param amount 销毁数量
     * @param reason 抵消原因（如：抵消2026Q3排放）
     */
    function retire(uint256 amount, string memory reason) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "Insufficient balance");
        balanceOf[msg.sender] -= amount;
        totalRetired += amount;
        emit CreditRetired(msg.sender, amount, reason);
        emit Transfer(msg.sender, address(0), amount);
        return true;
    }

    /**
     * @notice 碳信用交易：高排放企业向低碳企业购买
     */
    function tradeCredit(address seller, uint256 amount) external {
        require(balanceOf[seller] >= amount, "Seller insufficient balance");
        balanceOf[seller] -= amount;
        balanceOf[msg.sender] += amount;
        emit Transfer(seller, msg.sender, amount);
        emit CreditTraded(seller, msg.sender, amount);
    }
}
// Alice: optimize retire function gas

import React, { useState, useEffect, useCallback } from 'react';
import { ethers } from 'ethers';
import './App.css';

// 合约ABI (简化版 — 部署后从 artifacts 导入)
const CC_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function issueCredit(address to, uint256 amount, string memory reason)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function retire(uint256 amount, string memory reason) returns (bool)",
];

const DC_ABI = [
  "function registerData(string ipfsCid, bytes32 dataHash, string dataType, string description)",
  "function verifyData(bytes32) view returns (bool,string,address,string)",
  "function recordCount() view returns (uint256)",
];

const AC_ABI = [
  "function submitReport(string orgName, string period, bytes32 dataHash, string ipfsCid) returns (uint256)",
  "function approveReport(uint256 reportId)",
  "function getReportStatus(uint256) view returns (uint8,address,string,uint256)",
];

const CC_ADDR = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const DC_ADDR = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
const AC_ADDR = "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0";

export default function App() {
  const [provider, setProvider] = useState(null);
  const [signer, setSigner] = useState(null);
  const [account, setAccount] = useState('');
  const [tab, setTab] = useState('dashboard');
  const [ccContract, setCcContract] = useState(null);
  const [dcContract, setDcContract] = useState(null);
  const [acContract, setAcContract] = useState(null);
  const [ccBalance, setCcBalance] = useState('0');
  const [totalSupply, setTotalSupply] = useState('0');
  const [logs, setLogs] = useState([]);
  const [ipfsCid, setIpfsCid] = useState('');
  const [dataName, setDataName] = useState('');
  const [dataValue, setDataValue] = useState('');

  const addLog = (msg, type = 'info') => {
    setLogs(prev => [...prev.slice(-49), { msg, type, time: new Date().toLocaleTimeString() }]);
  };

  const connectWallet = useCallback(async () => {
    try {
      if (window.ethereum) {
        const prov = new ethers.BrowserProvider(window.ethereum);
        await window.ethereum.request({ method: 'eth_requestAccounts' });
        const sign = await prov.getSigner();
        const addr = await sign.getAddress();
        setProvider(prov);
        setSigner(sign);
        setAccount(addr);

        const cc = new ethers.Contract(CC_ADDR, CC_ABI, sign);
        const dc = new ethers.Contract(DC_ADDR, DC_ABI, sign);
        const ac = new ethers.Contract(AC_ADDR, AC_ABI, sign);
        setCcContract(cc);
        setDcContract(dc);
        setAcContract(ac);

        const bal = await cc.balanceOf(addr);
        const ts = await cc.totalSupply();
        setCcBalance(ethers.formatUnits(bal, 0));
        setTotalSupply(ethers.formatUnits(ts, 0));

        addLog(`钱包已连接: ${addr.slice(0, 6)}...${addr.slice(-4)}`, 'ok');
      } else {
        addLog('请安装 MetaMask 钱包', 'err');
      }
    } catch (e) {
      addLog('连接失败: ' + e.message, 'err');
    }
  }, []);

  const handleIssueCredit = async () => {
    if (!ccContract) return;
    try {
      const tx = await ccContract.issueCredit(account, 1000, "Carbon offset verification");
      await tx.wait();
      addLog('✅ 发行 1000 CC 碳信用', 'ok');
      const bal = await ccContract.balanceOf(account);
      setCcBalance(ethers.formatUnits(bal, 0));
    } catch (e) { addLog(e.message, 'err'); }
  };

  const handleRetire = async () => {
    if (!ccContract) return;
    try {
      const tx = await ccContract.retire(500, "抵消2026Q3排放");
      await tx.wait();
      addLog('♻️ 销毁 500 CC 抵消碳排放', 'ok');
    } catch (e) { addLog(e.message, 'err'); }
  };

  const handleRegisterData = async () => {
    if (!dcContract) return;
    try {
      const hash = ethers.keccak256(ethers.toUtf8Bytes(dataValue));
      const cid = ipfsCid || `ipfs://mock/${Date.now()}`;
      const tx = await dcContract.registerData(cid, hash, 'environment', dataName);
      await tx.wait();
      addLog(`📝 数据已注册: ${dataName} | CID: ${cid.slice(0,20)}...`, 'ok');
    } catch (e) { addLog(e.message, 'err'); }
  };

  const handleVerify = async () => {
    if (!dcContract) return;
    try {
      const hash = ethers.keccak256(ethers.toUtf8Bytes(dataValue));
      const result = await dcContract.verifyData(hash);
      addLog(result[0] ? '✅ 数据验证通过' : '❌ 数据不匹配', result[0] ? 'ok' : 'err');
    } catch (e) { addLog(e.message, 'err'); }
  };

  const handleSubmitReport = async () => {
    if (!acContract) return;
    try {
      const hash = ethers.keccak256(ethers.toUtf8Bytes(dataValue));
      const tx = await acContract.submitReport(dataName, '2026Q3', hash, ipfsCid || 'ipfs://report');
      const receipt = await tx.wait();
      addLog(`📋 审计报告已提交`, 'ok');
    } catch (e) { addLog(e.message, 'err'); }
  };

  return (
    <div className="app">
      <header className="header">
        <h1>⛓️ SmartCity DApp — Trusted Data Sandbox</h1>
        <div className="wallet-section">
          {account ? (
            <span className="wallet-connected">🟢 {account.slice(0,6)}...{account.slice(-4)}</span>
          ) : (
            <button className="btn btn-blue" onClick={connectWallet}>🔌 连接钱包 (MetaMask)</button>
          )}
        </div>
      </header>

      <nav className="tabs">
        {['dashboard','tokens','contracts','privacy','audit'].map(t => (
          <button key={t} className={`tab ${tab===t?'active':''}`} onClick={()=>setTab(t)}>
            {t==='dashboard'?'📊 仪表盘':t==='tokens'?'💰 碳信用':'📜 '+(t==='contracts'?'数据流通':t==='privacy'?'隐私网关':'审计合规')}
          </button>
        ))}
      </nav>

      <main className="content">
        {/* Dashboard */}
        {tab === 'dashboard' && (
          <div className="dashboard">
            <div className="stats-grid">
              <div className="stat-card"><div className="stat-value">{totalSupply}</div><div className="stat-label">CC 总供应</div></div>
              <div className="stat-card"><div className="stat-value">{ccBalance}</div><div className="stat-label">CC 余额</div></div>
              <div className="stat-card"><div className="stat-value">3</div><div className="stat-label">智能合约</div></div>
              <div className="stat-card"><div className="stat-value">{account?'✅':'❌'}</div><div className="stat-label">钱包状态</div></div>
            </div>

            <div className="panel">
              <h3>🎛️ 快速操作</h3>
              <div className="action-row">
                <input placeholder="数据名称" value={dataName} onChange={e=>setDataName(e.target.value)} />
                <input placeholder="数据值" value={dataValue} onChange={e=>setDataValue(e.target.value)} />
                <input placeholder="IPFS CID (可选)" value={ipfsCid} onChange={e=>setIpfsCid(e.target.value)} />
                <button className="btn btn-green" onClick={handleRegisterData}>📝 注册数据</button>
                <button className="btn btn-purple" onClick={handleVerify}>🔍 验证数据</button>
              </div>
            </div>
          </div>
        )}

        {/* Tokens */}
        {tab === 'tokens' && (
          <div className="tokens">
            <div className="stats-grid">
              <div className="stat-card cc"><div className="stat-value">{ccBalance}</div><div className="stat-label">CarbonCredit (CC)</div></div>
              <div className="stat-card"><div className="stat-value">{totalSupply}</div><div className="stat-label">总供应量</div></div>
            </div>
            <div className="action-row">
              <button className="btn btn-green" onClick={handleIssueCredit}>🏭 发行碳信用</button>
              <button className="btn btn-yellow" onClick={handleRetire}>♻️ 抵消碳排放</button>
            </div>
          </div>
        )}

        {/* Contracts / Data Circulation */}
        {tab === 'contracts' && (
          <div className="contracts">
            <div className="panel">
              <h3>📜 DataCirculationRegistry</h3>
              <p style={{color:'#94a3b8',fontSize:13,marginBottom:12}}>地址: {DC_ADDR}</p>
              <div className="action-row">
                <input placeholder="数据名称" value={dataName} onChange={e=>setDataName(e.target.value)} />
                <input placeholder="数据值" value={dataValue} onChange={e=>setDataValue(e.target.value)} />
                <button className="btn btn-green" onClick={handleRegisterData}>注册上链</button>
                <button className="btn btn-purple" onClick={handleVerify}>验证</button>
              </div>
            </div>
          </div>
        )}

        {/* Privacy Gateway */}
        {tab === 'privacy' && (
          <div className="privacy">
            <div className="panel">
              <h3>🔐 隐私网关 (IPFS + 链上哈希)</h3>
              <p style={{color:'#94a3b8',fontSize:13,marginBottom:12}}>
                原始数据 ← IPFS 去中心化存储<br/>
                SHA-256 哈希 ← 锚定到链上<br/>
                验证时：计算哈希 → 对比链上 → 不暴露原文
              </p>
              <div className="action-row">
                <input placeholder="IPFS CID" value={ipfsCid} onChange={e=>setIpfsCid(e.target.value)} />
                <input placeholder="数据值" value={dataValue} onChange={e=>setDataValue(e.target.value)} />
                <button className="btn btn-purple" onClick={handleVerify}>🔍 链上验证</button>
              </div>
            </div>
          </div>
        )}

        {/* Audit */}
        {tab === 'audit' && (
          <div className="audit">
            <div className="panel">
              <h3>📋 AuditCompliance — 审计合规</h3>
              <p style={{color:'#94a3b8',fontSize:13,marginBottom:12}}>地址: {AC_ADDR}</p>
              <div className="action-row">
                <input placeholder="机构名称" value={dataName} onChange={e=>setDataName(e.target.value)} />
                <input placeholder="数据值" value={dataValue} onChange={e=>setDataValue(e.target.value)} />
                <button className="btn btn-green" onClick={handleSubmitReport}>📋 提交审计报告</button>
              </div>
            </div>
          </div>
        )}
      </main>

      <div className="log-panel">
        <h3>📋 操作日志</h3>
        <div className="log-entries">
          {logs.map((l, i) => (
            <div key={i} className={`log-entry ${l.type}`}>
              <span className="log-time">[{l.time}]</span> {l.msg}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

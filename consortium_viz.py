# -*- coding: utf-8 -*-
"""
联盟链Web可视化 — 单文件Flask应用 (合并到SmartCity DApp)
运行: python consortium_viz.py
访问: http://localhost:5001
"""

import hashlib, json, os, sys, time, threading
from datetime import datetime
from flask import Flask, render_template_string, jsonify, request
from flask_cors import CORS

G = "\033[92m"; R = "\033[91m"; Y = "\033[93m"; C = "\033[96m"; X = "\033[0m"

BASE = os.path.dirname(os.path.abspath(__file__))
SHARED = os.path.join(BASE, "consortium_data", "shared_ledger")
DIFFICULTY = 3
os.makedirs(SHARED, exist_ok=True)


class Block:
    def __init__(self, index, timestamp, transactions, proof, previous_hash):
        self.index = index; self.timestamp = timestamp
        self.transactions = transactions; self.proof = proof
        self.previous_hash = previous_hash

    def to_dict(self):
        return {"index": self.index, "timestamp": self.timestamp,
                "transactions": self.transactions, "proof": self.proof,
                "previous_hash": self.previous_hash}

    def compute_hash(self):
        raw = json.dumps(self.to_dict(), sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(raw.encode()).hexdigest()


def pow_mine(last_proof):
    proof, tgt = 0, "0" * DIFFICULTY
    while hashlib.sha256(f"{last_proof}{proof}".encode()).hexdigest()[:DIFFICULTY] != tgt:
        proof += 1
    return proof


class Node:
    def __init__(self, name, org):
        self.name = name; self.org = org
        self.chain_file = os.path.join(BASE, "consortium_data", f"node_{name}", "chain.json")
        os.makedirs(os.path.dirname(self.chain_file), exist_ok=True)
        self.chain = []; self.pending = []
        self._init()

    def _init(self):
        if os.path.exists(self.chain_file):
            with open(self.chain_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            self.chain = [Block(**bd) for bd in data["chain"]]
            self.pending = data.get("pending", [])
        else:
            self.chain = [Block(0, time.time(),
                [{"type": "GENESIS", "sender": "CONSORTIUM",
                  "data": {"msg": "SmartCity Consortium Genesis"}}], 0, "0"*64)]
            self._save()

    def _save(self):
        with open(self.chain_file, "w", encoding="utf-8") as f:
            json.dump({"chain": [b.to_dict() for b in self.chain],
                        "pending": self.pending}, f, ensure_ascii=False, indent=2)

    def add(self, data: dict):
        self.pending.append({
            "type": "DATA", "sender": self.name, "timestamp": datetime.now().isoformat(),
            "data": data,
            "tx_id": hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]
        })
        self._save()

    def mine(self):
        if not self.pending: return None
        self.pending.append({"type": "REWARD", "sender": "SYSTEM", "recipient": self.name, "data": {"reward": 1.0}})
        proof = pow_mine(self.chain[-1].proof)
        block = Block(len(self.chain), time.time(), list(self.pending), proof, self.chain[-1].compute_hash())
        self.pending = []
        self.chain.append(block)
        self._save()
        fname = f"b{block.index:04d}_{self.name}.json"
        with open(os.path.join(SHARED, fname), "w", encoding="utf-8") as f:
            json.dump(block.to_dict(), f, ensure_ascii=False)
        return block

    def sync(self):
        n = 0
        for fn in sorted(os.listdir(SHARED)):
            if not fn.startswith("b"): continue
            with open(os.path.join(SHARED, fn), "r", encoding="utf-8") as f:
                bd = json.load(f)
            idx = bd["index"]
            if idx < len(self.chain) or idx > len(self.chain):
                continue
            prev = self.chain[-1]
            tgt = "0" * DIFFICULTY
            if hashlib.sha256(f"{prev.proof}{bd['proof']}".encode()).hexdigest()[:DIFFICULTY] != tgt:
                continue
            if bd["previous_hash"] != prev.compute_hash():
                continue
            self.chain.append(Block(**bd)); n += 1
        if n: self._save()
        return n

    def valid(self):
        for i in range(1, len(self.chain)):
            if self.chain[i].previous_hash != self.chain[i-1].compute_hash(): return False
        return True

    def tamper(self, block_idx):
        if block_idx >= len(self.chain) or block_idx < 1: return False
        for tx in self.chain[block_idx].transactions:
            if tx["type"] == "DATA":
                old = tx["data"].get("value", "")
                tx["data"]["value"] = "FAKE_DATA"
                tx["data"]["hash"] = hashlib.sha256(b"FAKE").hexdigest()
                self._save(); return old
        return False

    def status(self):
        return {"org": self.org, "name": self.name, "blocks": len(self.chain),
                "txs": sum(len(b.transactions) for b in self.chain),
                "valid": self.valid(),
                "latest_hash": self.chain[-1].compute_hash()[:16] if self.chain else "",
                "pending": len(self.pending)}

    def blocks_data(self):
        return [{"index": b.index, "hash": b.compute_hash()[:20],
                 "prev": b.previous_hash[:16], "proof": b.proof,
                 "txs": [f"{tx['type']}:{str(tx.get('data',{}))[:40]}" for tx in b.transactions],
                 "time": datetime.fromtimestamp(b.timestamp).strftime("%H:%M:%S")} for b in self.chain]


NODES = {"epa": Node("epa", "市环境保护局"), "transport": Node("transport", "市交通运输局"),
         "energy": Node("energy", "市能源管理局"), "audit": Node("audit", "市审计署")}
node_order = ["epa", "transport", "energy", "audit"]

app = Flask(__name__)
CORS(app)

HTML = r'''
<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>联盟链可视化 — SmartCity Consortium</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',system-ui,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh}
.header{background:#1e293b;border-bottom:1px solid #334155;padding:16px 24px;display:flex;align-items:center;justify-content:space-between}
.header h1{font-size:20px;color:#38bdf8}
.header span{color:#64748b;font-size:13px}
.nodes{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;padding:24px}
.node-card{background:#1e293b;border-radius:12px;padding:20px;border:1px solid #334155;transition:all .3s}
.node-card:hover{border-color:#38bdf8}
.node-card h3{font-size:16px;margin-bottom:12px}
.node-card .org{color:#94a3b8;font-size:12px;margin-bottom:8px}
.node-card .stats{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px}
.node-card .stat{background:#0f172a;padding:10px;border-radius:8px;text-align:center}
.node-card .stat .val{font-size:20px;font-weight:700}
.node-card .stat .lbl{font-size:11px;color:#64748b;margin-top:4px}
.valid{color:#22c55e}.invalid{color:#ef4444}
.btn{display:inline-block;padding:8px 16px;border-radius:8px;border:none;cursor:pointer;font-size:13px;font-weight:600;transition:all .2s;margin:4px}
.btn-mine{background:#f59e0b;color:#000}.btn-mine:hover{background:#d97706}
.btn-add{background:#3b82f6;color:#fff}.btn-add:hover{background:#2563eb}
.btn-sync{background:#22c55e;color:#000}.btn-sync:hover{background:#16a34a}
.btn-tamper{background:#ef4444;color:#fff}.btn-tamper:hover{background:#dc2626}
.btn-verify{background:#8b5cf6;color:#fff}.btn-verify:hover{background:#7c3aed}
.actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.controls{background:#1e293b;border:1px solid #334155;border-radius:12px;margin:0 24px 24px;padding:20px}
.controls h3{margin-bottom:12px;font-size:16px}
.controls-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.controls input,.controls select{background:#0f172a;border:1px solid #334155;color:#e2e8f0;padding:8px 12px;border-radius:8px;font-size:14px}
.controls input{width:150px}.controls select{width:140px}
.blocks-section{background:#1e293b;border:1px solid #334155;border-radius:12px;margin:0 24px 24px;padding:20px}
.blocks-section h3{margin-bottom:12px;font-size:16px}
.block-row{display:flex;align-items:center;gap:16px;padding:12px;background:#0f172a;border-radius:8px;margin-bottom:8px;font-size:13px;font-family:monospace}
.block-row .idx{color:#38bdf8;font-weight:700;min-width:40px}
.block-row .hash{color:#a78bfa;flex:1;word-break:break-all}
.block-row .proof{color:#f59e0b;min-width:60px}
.block-row .tx-count{color:#64748b;min-width:50px}
#log{background:#0f172a;border:1px solid #334155;border-radius:8px;margin:16px 24px;padding:16px;max-height:200px;overflow-y:auto;font-size:13px;font-family:monospace}
#log .ok{color:#22c55e}#log .err{color:#ef4444}#log .info{color:#64748b}
.chain-link{color:#334155;font-size:20px}
.tab-bar{display:flex;gap:4px;margin:0 24px}
.tab{background:#1e293b;border:1px solid #334155;color:#94a3b8;padding:10px 20px;border-radius:8px 8px 0 0;cursor:pointer;font-size:14px;border-bottom:none}
.tab.active{background:#0f172a;color:#38bdf8;border-color:#38bdf8}
</style>
</head>
<body>
<div class="header">
  <h1>⛓️ 智慧城市联盟链 — 4节点可视化</h1>
  <span>环保局 · 交通局 · 能源局 · 审计署 | PoW难度:3 | 本地运行</span>
</div>

<div class="tab-bar">
  <div class="tab active" onclick="showTab('dashboard')">📊 仪表盘</div>
  <div class="tab" onclick="showTab('blocks')">🧱 区块链浏览器</div>
</div>

<div id="tab-dashboard">
<div class="controls">
  <h3>🎛️ 操作面板</h3>
  <div class="controls-row">
    <select id="node-select">
      <option value="epa">市环境保护局</option>
      <option value="transport">市交通运输局</option>
      <option value="energy">市能源管理局</option>
      <option value="audit">市审计署</option>
    </select>
    <input id="data-name" placeholder="数据名称 (如: CO2排放)">
    <input id="data-value" placeholder="数据值 (如: 125.5吨)">
    <button class="btn btn-add" onclick="addData()">+ 录入数据</button>
    <button class="btn btn-mine" onclick="mineBlock()">⛏ 挖矿出块</button>
    <button class="btn btn-sync" onclick="syncAll()">🔄 全网同步</button>
    <button class="btn btn-tamper" onclick="tamperNode()">⚠ 模拟篡改</button>
    <button class="btn btn-verify" onclick="verifyAll()">🔍 验证全部</button>
    <button class="btn" style="background:#64748b;color:#fff" onclick="resetAll()">🗑 重置</button>
  </div>
</div>

<div class="nodes" id="nodes-container">
  <div style="grid-column:1/-1;text-align:center;color:#64748b;padding:40px">加载中...</div>
</div>
</div>

<div id="tab-blocks" style="display:none">
<div class="blocks-section">
  <h3>🧱 区块链详情 <select id="block-node-select" onchange="showBlocks()" style="margin-left:12px">
    <option value="epa">市环境保护局</option>
    <option value="transport">市交通运输局</option>
    <option value="energy">市能源管理局</option>
    <option value="audit">市审计署</option>
  </select></h3>
  <div id="blocks-container">选择节点查看区块链</div>
</div>
</div>

<div id="log"><span class="info">系统就绪 — 等待操作...</span></div>

<script>
function log(msg, cls='info'){let d=document.getElementById('log');d.innerHTML+=`<div class="${cls}">[${new Date().toLocaleTimeString()}] ${msg}</div>`;d.scrollTop=d.scrollHeight}
function showTab(t){document.querySelectorAll('#tab-dashboard,#tab-blocks').forEach(e=>e.style.display='none');document.querySelectorAll('.tab').forEach(e=>e.classList.remove('active'));document.getElementById('tab-'+t).style.display='block';event.target.classList.add('active')}

async function refresh(){let r=await fetch('/api/status');let d=await r.json();let c=document.getElementById('nodes-container');c.innerHTML=d.nodes.map(n=>`
<div class="node-card">
  <h3>🖥️ ${n.org}</h3>
  <div class="org">节点: ${n.name}</div>
  <div class="stats">
    <div class="stat"><div class="val">${n.blocks}</div><div class="lbl">区块</div></div>
    <div class="stat"><div class="val">${n.txs}</div><div class="lbl">交易</div></div>
    <div class="stat"><div class="val ${n.valid?'valid':'invalid'}">${n.valid?'✅':'❌'}</div><div class="lbl">完整性</div></div>
    <div class="stat"><div class="val">${n.pending}</div><div class="lbl">待挖</div></div>
  </div>
  <div style="font-size:11px;color:#64748b;margin-bottom:8px">最新哈希: ${n.latest_hash}</div>
  <div class="actions">
    <button class="btn btn-add" onclick="quickAdd('${n.name}')">+ 录入</button>
    <button class="btn btn-mine" onclick="quickMine('${n.name}')">⛏ 挖矿</button>
    <button class="btn btn-tamper" onclick="quickTamper('${n.name}')">⚠ 篡改</button>
  </div>
</div>`).join('')}

async function addData(){let n=document.getElementById('node-select').value;let k=document.getElementById('data-name').value;let v=document.getElementById('data-value').value;if(!k||!v){log('请填写数据名称和值','err');return};let r=await fetch('/api/add',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({node:n,name:k,value:v})});let d=await r.json();log(d.msg,d.ok?'ok':'err');document.getElementById('data-name').value='';document.getElementById('data-value').value='';refresh()}
async function mineBlock(){let n=document.getElementById('node-select').value;let r=await fetch('/api/mine',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({node:n})});let d=await r.json();log(d.msg,d.ok?'ok':'err');refresh()}
async function syncAll(){let r=await fetch('/api/sync',{method:'POST'});let d=await r.json();log(d.msg,d.ok?'ok':'info');refresh()}
async function tamperNode(){let n=document.getElementById('node-select').value;let r=await fetch('/api/tamper',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({node:n})});let d=await r.json();log(d.msg,d.ok?'err':'ok');refresh()}
async function verifyAll(){let r=await fetch('/api/verify');let d=await r.json();log(d.msg,'info');refresh()}
async function resetAll(){if(!confirm('确认重置所有数据？'))return;let r=await fetch('/api/reset',{method:'POST'});let d=await r.json();log(d.msg,'info');refresh();showBlocks()}

async function quickAdd(n){document.getElementById('node-select').value=n;document.getElementById('data-name').focus()}
async function quickMine(n){let r=await fetch('/api/mine',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({node:n})});let d=await r.json();log(d.msg,d.ok?'ok':'err');refresh()}
async function quickTamper(n){let r=await fetch('/api/tamper',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({node:n})});let d=await r.json();log(d.msg,d.ok?'err':'ok');refresh()}

async function showBlocks(){let n=document.getElementById('block-node-select').value;let r=await fetch('/api/blocks/'+n);let d=await r.json();let c=document.getElementById('blocks-container');c.innerHTML='<div class="chain-link" style="text-align:center;padding:8px">⬇ 创世块 ⬇</div>'+d.blocks.map(b=>`
<div class="block-row">
  <div class="idx">#${b.index}</div>
  <div class="hash">${b.hash}...</div>
  <div class="proof">PoW:${b.proof}</div>
  <div class="tx-count">${b.txs.length}tx</div>
</div>
<div class="chain-link" style="text-align:center;padding:4px">⬇</div>`).join('')+'<div style="text-align:center;color:#64748b;padding:8px">🔗 链尾</div>'}
refresh();showBlocks();setInterval(refresh,3000)
</script>
</body>
</html>
'''


@app.route("/")
def index():
    return render_template_string(HTML)


@app.route("/api/status")
def api_status():
    return jsonify({"nodes": [n.status() for n in NODES.values()]})

@app.route("/api/add", methods=["POST"])
def api_add():
    d = request.json; node = NODES.get(d["node"])
    if not node: return jsonify({"ok": False, "msg": "节点不存在"})
    node.add({"name": d["name"], "value": d["value"],
              "hash": hashlib.sha256(d["value"].encode()).hexdigest()})
    return jsonify({"ok": True, "msg": f"[{node.org}] 录入: {d['name']}={d['value']}"})

@app.route("/api/mine", methods=["POST"])
def api_mine():
    d = request.json; node = NODES.get(d["node"])
    if not node: return jsonify({"ok": False, "msg": "节点不存在"})
    if not node.pending: return jsonify({"ok": False, "msg": f"[{node.org}] 无待挖交易"})
    t0 = time.time(); blk = node.mine(); elapsed = time.time() - t0
    for n in NODES.values():
        if n != node: n.sync()
    return jsonify({"ok": True, "msg": f"[{node.org}] ⛏ 出块#{blk.index} ({elapsed:.2f}s) → 全网广播"})

@app.route("/api/sync", methods=["POST"])
def api_sync():
    total = sum(n.sync() for n in NODES.values())
    return jsonify({"ok": True, "msg": f"全网同步完成，{total}个新区块"})

@app.route("/api/tamper", methods=["POST"])
def api_tamper():
    d = request.json; node = NODES.get(d["node"])
    if not node: return jsonify({"ok": False, "msg": "节点不存在"})
    if len(node.chain) < 3: return jsonify({"ok": False, "msg": "需要至少3个区块"})
    old = node.tamper(len(node.chain)-1)
    if old:
        node._init()
        return jsonify({"ok": True, "msg": f"[{node.org}] ⚠ 区块#{len(node.chain)-2}被篡改! {old} → FAKE_DATA → 链断裂!"})
    return jsonify({"ok": False, "msg": "篡改失败"})

@app.route("/api/verify")
def api_verify():
    results = [f"{'✅' if n.valid() else '❌'} {n.org}" for n in NODES.values()]
    return jsonify({"ok": True, "msg": "验证结果: " + " | ".join(results)})

@app.route("/api/blocks/<name>")
def api_blocks(name):
    node = NODES.get(name)
    return jsonify({"blocks": node.blocks_data() if node else []})

@app.route("/api/reset", methods=["POST"])
def api_reset():
    global NODES
    for d in [SHARED] + [os.path.join(BASE, "consortium_data", f"node_{n}") for n in node_order]:
        if os.path.exists(d):
            for f in os.listdir(d): os.remove(os.path.join(d, f))
    NODES = {n: Node(n, org) for n, org in [("epa", "市环境保护局"), ("transport", "市交通运输局"),
                ("energy", "市能源管理局"), ("audit", "市审计署")]}
    return jsonify({"ok": True, "msg": "已重置 — 所有节点重新初始化"})


if __name__ == "__main__":
    print(f"{C}╔{'═'*50}╗{X}")
    print(f"{C}║{X}  联盟链Web可视化 (SmartCity DApp)  {C}║{X}")
    print(f"{C}║{X}  访问: {G}http://localhost:5001{X}  {C}║{X}")
    print(f"{C}╚{'═'*50}╝{X}")
    app.run(host="0.0.0.0", port=5001, debug=False)

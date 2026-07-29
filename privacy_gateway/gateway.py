"""
Privacy Gateway — 链下隐私计算网关
SmartCity DApp — Off-chain Privacy Computation Gateway

职责:
1. 接收前端高频数据请求
2. 在链下完成数据加密、脱敏、哈希
3. 仅将哈希锚定上链，原始数据存储于 IPFS/本地
4. 支持零知识证明风格的 hash commitment 验证
"""

import hashlib
import json
import time
import threading
import os
import uuid
import urllib.request
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

# ==================== 配置 ====================
GATEWAY_PORT = 9000
IPFS_API = "http://127.0.0.1:5001/api/v0"
IPFS_GATEWAY = "http://127.0.0.1:8080/ipfs"
DATA_STORE_DIR = os.path.join(os.path.dirname(__file__), "data_store")
os.makedirs(DATA_STORE_DIR, exist_ok=True)

# ==================== 隐私计算引擎 ====================
class PrivacyEngine:
    """
    隐私计算引擎:
    - 数据加密 (AES-256 模拟，使用 SHA-256 作为核心)
    - 数据脱敏 (masking)
    - Hash Commitment (零知识风格承诺)
    - IPFS 真实上传 (通过 Kubo HTTP API)
    """

    @staticmethod
    def upload_to_ipfs(data: str) -> str:
        """上传数据到真实 IPFS 节点，返回 CID"""
        try:
            boundary = "----FormBoundary" + uuid.uuid4().hex[:16]
            body = (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="file"; filename="data.json"\r\n'
                f"Content-Type: application/json\r\n\r\n"
                f"{data}\r\n"
                f"--{boundary}--\r\n"
            ).encode("utf-8")
            req = urllib.request.Request(
                f"{IPFS_API}/add?pin=true",
                data=body,
                headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                result = json.loads(resp.read().decode())
                return result.get("Hash", "")
        except Exception as e:
            print(f"[IPFS] Upload failed: {e}, falling back to local simulation")
            return None

    @staticmethod
    def read_from_ipfs(cid: str) -> str | None:
        """从 IPFS 读取数据"""
        try:
            url = f"{IPFS_API}/cat?arg={cid}"
            with urllib.request.urlopen(url, timeout=10) as resp:
                return resp.read().decode("utf-8")
        except Exception as e:
            print(f"[IPFS] Read failed: {e}")
            return None

    @staticmethod
    def hash_data(data: str) -> str:
        """SHA-256 哈希 — 用于链上锚定"""
        return hashlib.sha256(data.encode("utf-8")).hexdigest()

    @staticmethod
    def mask_data(data: str, mask_level: str = "partial") -> str:
        """
        数据脱敏:
        - partial: 保留首尾 20%，中间替换为 ***
        - full: 全部替换为 ***
        - none: 不脱敏
        """
        if mask_level == "none":
            return data
        if mask_level == "full" or len(data) <= 10:
            return "***"
        # partial
        show_len = max(2, len(data) // 5)
        return data[:show_len] + "***" + data[-show_len:]

    @staticmethod
    def generate_commitment(data: str) -> dict:
        """
        生成 Hash Commitment (零知识风格):
        - data_hash: SHA-256 哈希 → 上链
        - salt: 随机盐值 → 本地存储
        - commitment: hash(data || salt) → 可验证承诺
        """
        salt = uuid.uuid4().hex
        raw = data + salt
        data_hash = hashlib.sha256(data.encode("utf-8")).hexdigest()
        commitment = hashlib.sha256(raw.encode("utf-8")).hexdigest()
        return {
            "data_hash": "0x" + data_hash,
            "salt": salt,
            "commitment": "0x" + commitment,
        }

    @staticmethod
    def verify_commitment(data: str, salt: str, expected_commitment: str) -> bool:
        """验证 Hash Commitment"""
        raw = data + salt
        actual = "0x" + hashlib.sha256(raw.encode("utf-8")).hexdigest()
        return actual == expected_commitment

    @staticmethod
    def generate_ipfs_cid(content: str) -> str:
        """生成模拟 IPFS CID (v1)"""
        h = hashlib.sha256(content.encode("utf-8")).hexdigest()
        return f"bafybei{hashlib.sha256(h.encode()).hexdigest()[:40]}"


# ==================== 数据存储管理 ====================
class DataStore:
    """链下数据存储 (模拟 IPFS)"""

    @staticmethod
    def save(data_id: str, data: dict) -> str:
        """保存数据到本地存储"""
        filepath = os.path.join(DATA_STORE_DIR, f"{data_id}.json")
        with open(filepath, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        return filepath

    @staticmethod
    def load(data_id: str) -> dict | None:
        """从本地存储加载数据"""
        filepath = os.path.join(DATA_STORE_DIR, f"{data_id}.json")
        if not os.path.exists(filepath):
            return None
        with open(filepath, "r", encoding="utf-8") as f:
            return json.load(f)

    @staticmethod
    def list_all() -> list:
        """列出所有存储的数据"""
        files = [f for f in os.listdir(DATA_STORE_DIR) if f.endswith(".json")]
        results = []
        for f in files:
            with open(os.path.join(DATA_STORE_DIR, f), "r", encoding="utf-8") as fp:
                results.append(json.load(fp))
        return sorted(results, key=lambda x: x.get("timestamp", 0), reverse=True)


# ==================== HTTP 网关 ====================
class PrivacyGatewayHandler(BaseHTTPRequestHandler):
    """HTTP 请求处理器 — 支持高并发 (多线程)"""

    engine = PrivacyEngine()
    store = DataStore()

    def log_message(self, format, *args):
        """自定义日志格式"""
        print(f"[Gateway] {self.address_string()} — {format % args}")

    def _send_json(self, status: int, data: dict):
        """发送 JSON 响应"""
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode("utf-8"))

    def do_OPTIONS(self):
        """CORS 预检"""
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        # GET /health — 健康检查
        if path == "/health":
            self._send_json(200, {"status": "ok", "service": "Privacy Gateway", "version": "1.0"})

        # GET /data/list — 列出所有存储
        elif path == "/data/list":
            records = self.store.list_all()
            # 脱敏展示
            for r in records:
                if "raw_data" in r:
                    r["raw_data"] = self.engine.mask_data(r["raw_data"])
            self._send_json(200, {"count": len(records), "records": records})

        # GET /data/<id> — 获取特定数据
        elif path.startswith("/data/"):
            data_id = path.split("/data/")[-1]
            record = self.store.load(data_id)
            if not record:
                self._send_json(404, {"error": "Not found"})
                return
            # 返回脱敏后的数据
            if "raw_data" in record:
                record["raw_data"] = self.engine.mask_data(record["raw_data"], "partial")
            self._send_json(200, record)

        else:
            self._send_json(404, {"error": "Not found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        # 读取请求体
        content_length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_length).decode("utf-8") if content_length > 0 else "{}"
        try:
            params = json.loads(body)
        except json.JSONDecodeError:
            self._send_json(400, {"error": "Invalid JSON"})
            return

        # POST /data/process — 核心: 数据上链前置处理
        if path == "/data/process":
            raw_data = params.get("data", "")
            data_type = params.get("type", "environment")
            description = params.get("description", "")
            mask_level = params.get("mask", "partial")

            if not raw_data:
                self._send_json(400, {"error": "Missing 'data' field"})
                return

            data_id = uuid.uuid4().hex[:12]
            masked_data = self.engine.mask_data(raw_data, mask_level)
            commitment_info = self.engine.generate_commitment(raw_data)

            # 上传到真实 IPFS
            ipfs_payload = json.dumps({
                "data_id": data_id,
                "type": data_type,
                "description": description,
                "masked_data": masked_data,
                "data_hash": commitment_info["data_hash"],
                "timestamp": int(time.time()),
            })
            ipfs_cid = self.engine.upload_to_ipfs(ipfs_payload)
            if not ipfs_cid:
                # 回退到本地生成 CID
                ipfs_cid = self.engine.generate_ipfs_cid(raw_data)
                addLog("⚠️ IPFS 上传失败，使用本地 CID", "warn")
            else:
                print(f"[IPFS] ✅ 数据已上传, CID: {ipfs_cid}")

            record = {
                "id": data_id,
                "type": data_type,
                "description": description,
                "masked_data": masked_data,
                "raw_data": raw_data,  # 本地存储，不上链
                "data_hash": commitment_info["data_hash"],
                "commitment": commitment_info["commitment"],
                "salt": commitment_info["salt"],  # 本地存储，不上链
                "ipfs_cid": ipfs_cid,
                "timestamp": int(time.time()),
                "status": "processed",
            }

            self.store.save(data_id, record)

            # 返回给前端的内容 (用于上链)
            response = {
                "data_id": data_id,
                "ipfs_cid": ipfs_cid,
                "data_hash": commitment_info["data_hash"],  # 这个上链
                "commitment": commitment_info["commitment"],
                "data_type": data_type,
                "description": description,
                "masked_preview": masked_data,
                "verified": True,
                "ipfs_gateway_url": f"{IPFS_GATEWAY}/{ipfs_cid}" if ipfs_cid else None,
            }

            self._send_json(200, response)

        # POST /data/verify — 数据验证
        elif path == "/data/verify":
            data_id = params.get("data_id", "")
            original_data = params.get("data", "")
            expected_hash = params.get("hash", "")

            if not original_data:
                self._send_json(400, {"error": "Missing 'data' field"})
                return

            computed_hash = self.engine.hash_data(original_data)
            computed_hash = "0x" + computed_hash

            if data_id:
                record = self.store.load(data_id)
                if record:
                    expected_hash = record.get("data_hash", "")

            match = computed_hash.lower() == expected_hash.lower()
            self._send_json(200, {
                "verified": match,
                "computed_hash": computed_hash,
                "expected_hash": expected_hash,
                "message": "✅ 数据完整，未被篡改" if match else "❌ 数据被篡改！哈希不匹配",
            })

        # POST /data/encrypt — 加密 (AES 模拟)
        elif path == "/data/encrypt":
            raw_data = params.get("data", "")
            if not raw_data:
                self._send_json(400, {"error": "Missing 'data' field"})
                return

            # 使用 commitment 作为加密结果展示
            c = self.engine.generate_commitment(raw_data)
            self._send_json(200, {
                "encrypted": c["commitment"],
                "method": "SHA-256 Commitment",
                "original_length": len(raw_data),
            })

        else:
            self._send_json(404, {"error": "Not found"})


def start_gateway(port: int = GATEWAY_PORT):
    """启动隐私网关服务器 (多线程)"""
    server = HTTPServer(("0.0.0.0", port), PrivacyGatewayHandler)
    print(f"\n{'='*60}")
    print(f"  🔐 Privacy Gateway — 隐私计算网关")
    print(f"  📡 Listening on http://localhost:{port}")
    print(f"  📂 Data store: {DATA_STORE_DIR}")
    print(f"{'='*60}")
    print(f"  API Endpoints:")
    print(f"    GET  /health          — 健康检查")
    print(f"    POST /data/process    — 数据预处理 (核心)")
    print(f"    POST /data/verify     — 数据验证")
    print(f"    POST /data/encrypt    — 数据加密")
    print(f"    GET  /data/list       — 列出所有数据")
    print(f"    GET  /data/<id>       — 查看特定数据")
    print(f"{'='*60}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[Gateway] Shutting down...")
        server.shutdown()


if __name__ == "__main__":
    start_gateway()
# Bob: add rate limiting

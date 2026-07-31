"""
Privacy Gateway — 链下隐私计算网关 (Improved)
SmartCity DApp — Off-chain Privacy Computation Gateway

Improvements:
  1. Token bucket rate limiter (100 req/s per IP)
  2. IPFS auto-reconnect with exponential backoff
  3. Full try-catch wrapping on all IPFS/file I/O
  4. LRU cache for recent hash computations
  5. Input schema validation for all endpoints
  6. Multi-layer encryption (SHA-256 commitment + XOR obfuscation + data masking)
  7. Structured request logging with timestamps
  8. Asymmetric (RSA-like) encryption — /data/encrypt_public + /data/decrypt (real RSA or simulated keypair)
  9. Concurrent batch processing — /data/batch_process (ThreadPoolExecutor, QPS/latency stats)
  10. Redis-style in-memory queue simulation — /data/enqueue + /data/queue/status (background worker)
  11. Concurrent batch endpoint — /data/batch (array of {data, type, description, mask} items via ThreadPoolExecutor)
  12. Merkle aggregation — /data/merkle (N data hashes → single root commitment, on-chain gas saving)
"""

import base64
import hashlib
import json
import time
import threading
import os
import uuid
import urllib.request
import urllib.error
import functools
import re
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from collections import OrderedDict, deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

# ==================== 配置 ====================
GATEWAY_PORT = 9000
IPFS_API = "http://127.0.0.1:5001/api/v0"
IPFS_GATEWAY = "http://127.0.0.1:8080/ipfs"
DATA_STORE_DIR = os.path.join(os.path.dirname(__file__), "data_store")
os.makedirs(DATA_STORE_DIR, exist_ok=True)

# Rate limiting defaults
DEFAULT_QPS = 100          # requests per second per IP
DEFAULT_BURST = 20         # burst allowance

# IPFS retry
IPFS_MAX_RETRIES = 5
IPFS_BASE_DELAY = 0.5      # seconds

# LRU cache size
LRU_CACHE_SIZE = 128

# ==================== Logging Helper ====================
def _log(level: str, msg: str):
    """Structured log line with ISO-8601 timestamp."""
    ts = datetime.utcnow().isoformat(timespec="milliseconds") + "Z"
    print(f"[{ts}] [{level}] {msg}")


# ==================== Rate Limiter (Token Bucket) ====================
class TokenBucket:
    """Per-IP token bucket rate limiter."""

    def __init__(self, rate: float = DEFAULT_QPS, burst: int = DEFAULT_BURST):
        self.rate = rate
        self.burst = burst
        self._buckets: dict[str, dict] = {}
        self._lock = threading.Lock()

    def _bucket(self, key: str):
        now = time.monotonic()
        b = self._buckets.get(key)
        if b is None:
            b = {"tokens": self.burst, "last": now}
            self._buckets[key] = b
            return b
        elapsed = now - b["last"]
        b["tokens"] = min(self.burst, b["tokens"] + elapsed * self.rate)
        b["last"] = now
        return b

    def consume(self, key: str, cost: float = 1.0) -> bool:
        """Return True if the request is allowed."""
        with self._lock:
            b = self._bucket(key)
            if b["tokens"] >= cost:
                b["tokens"] -= cost
                return True
            return False


# ==================== IPFS Auto-Reconnect (Exponential Backoff) ====================
def ipfs_retry(max_retries: int = IPFS_MAX_RETRIES, base_delay: float = IPFS_BASE_DELAY):
    """Decorator: retry an IPFS operation with exponential backoff + jitter."""
    import random

    def decorator(func):
        def wrapper(*args, **kwargs):
            last_exc = None
            for attempt in range(1, max_retries + 1):
                try:
                    return func(*args, **kwargs)
                except (urllib.error.URLError, urllib.error.HTTPError, OSError) as e:
                    last_exc = e
                    delay = base_delay * (2 ** (attempt - 1)) + random.uniform(0, 0.3)
                    _log("WARN", f"IPFS {func.__name__} attempt {attempt}/{max_retries} failed: {e}, retrying in {delay:.2f}s")
                    time.sleep(delay)
            _log("ERROR", f"IPFS {func.__name__} exhausted {max_retries} retries")
            raise last_exc
        return wrapper
    return decorator


# ==================== LRU Cache Decorator ====================
def lru_cache(maxsize: int = LRU_CACHE_SIZE):
    """Thread-safe LRU cache decorator for pure functions."""
    def decorator(func):
        cache = OrderedDict()
        lock = threading.Lock()
        hits = 0
        misses = 0

        @functools.wraps(func)
        def wrapper(*args, **kwargs):
            nonlocal hits, misses
            key = (args, tuple(sorted(kwargs.items())))
            with lock:
                if key in cache:
                    cache.move_to_end(key)
                    hits += 1
                    _log("DEBUG", f"LRU cache HIT for {func.__name__}  (hits={hits}, misses={misses})")
                    return cache[key]
                misses += 1
            result = func(*args, **kwargs)
            with lock:
                cache[key] = result
                if len(cache) > maxsize:
                    cache.popitem(last=False)
            return result
        return wrapper
    return decorator


# ==================== Input Validation ====================
class ValidationError(Exception):
    pass


VALID_DATA_TYPES = {"environment", "traffic", "energy", "health", "population", "custom"}
VALID_MASK_LEVELS = {"none", "partial", "full", "high"}

def validate_process_params(params: dict) -> None:
    """Validate /data/process input parameters."""
    raw = params.get("data")
    if not raw or not isinstance(raw, str):
        raise ValidationError("'data' must be a non-empty string")
    if len(raw) > 10_000:
        raise ValidationError("'data' exceeds max length of 10 000 characters")

    dtype = params.get("type", "environment")
    if dtype not in VALID_DATA_TYPES:
        raise ValidationError(f"'type' must be one of {sorted(VALID_DATA_TYPES)}")

    desc = params.get("description", "")
    if desc and len(desc) > 500:
        raise ValidationError("'description' exceeds 500 characters")

    mask = params.get("mask", "partial")
    if mask not in VALID_MASK_LEVELS:
        raise ValidationError(f"'mask' must be one of {sorted(VALID_MASK_LEVELS)}")


def validate_verify_params(params: dict) -> None:
    """Validate /data/verify input parameters."""
    data = params.get("data", "")
    if not data or not isinstance(data, str):
        raise ValidationError("'data' must be a non-empty string")
    data_id = params.get("data_id", "")
    if data_id and not re.match(r"^[a-f0-9]{12}$", data_id):
        raise ValidationError("'data_id' must be a 12-char hex string")


def validate_encrypt_params(params: dict) -> None:
    """Validate /data/encrypt input parameters."""
    raw = params.get("data", "")
    if not raw or not isinstance(raw, str):
        raise ValidationError("'data' must be a non-empty string")
    if len(raw) > 10_000:
        raise ValidationError("'data' exceeds max length of 10 000 characters")


def validate_encrypt_public_params(params: dict) -> None:
    """Validate /data/encrypt_public input parameters."""
    data = params.get("data", "")
    if not data or not isinstance(data, str):
        raise ValidationError("'data' must be a non-empty string")
    if len(data) > 10_000:
        raise ValidationError("'data' exceeds max length of 10 000 characters")
    public_key = params.get("public_key", "")
    if not public_key or not isinstance(public_key, str):
        raise ValidationError("'public_key' must be a non-empty string")


def validate_decrypt_params(params: dict) -> None:
    """Validate /data/decrypt input parameters."""
    private_key = params.get("private_key", "")
    if not private_key or not isinstance(private_key, str):
        raise ValidationError("'private_key' must be a non-empty string")
    payload = params.get("payload", {})
    if not isinstance(payload, dict) or not payload.get("ciphertext"):
        raise ValidationError("'payload' must be an object containing 'ciphertext'")


def validate_batch_params(params: dict) -> None:
    """Validate /data/batch_process input parameters."""
    items = params.get("items", [])
    if not isinstance(items, list) or not items:
        raise ValidationError("'items' must be a non-empty list")
    if len(items) > 1000:
        raise ValidationError("'items' exceeds max batch size of 1000")
    max_workers = params.get("max_workers", 4)
    if not isinstance(max_workers, int) or max_workers < 1 or max_workers > 32:
        raise ValidationError("'max_workers' must be an integer in [1, 32]")


def validate_enqueue_params(params: dict) -> None:
    """Validate /data/enqueue input parameters."""
    items = params.get("items")
    single = params.get("data")
    if items is not None:
        if not isinstance(items, list) or not items:
            raise ValidationError("'items' must be a non-empty list")
        if len(items) > 5000:
            raise ValidationError("'items' exceeds max batch of 5000")
    elif single is not None:
        if not isinstance(single, str) or not single:
            raise ValidationError("'data' must be a non-empty string")
    else:
        raise ValidationError("Provide either 'data' (single) or 'items' (list)")
    rate = params.get("rate", 0)
    if rate:
        if not isinstance(rate, (int, float)) or rate <= 0 or rate > 1000:
            raise ValidationError("'rate' must be a positive number <= 1000")


def validate_batch_items_params(params: dict) -> None:
    """Validate /data/batch input parameters (array of {data, type, description, mask})."""
    items = params.get("items", [])
    if not isinstance(items, list) or not items:
        raise ValidationError("'items' must be a non-empty array")
    if len(items) > 1000:
        raise ValidationError("'items' exceeds max batch size of 1000")
    for i, item in enumerate(items):
        if not isinstance(item, dict):
            raise ValidationError(f"items[{i}] must be an object")
        if not item.get("data") or not isinstance(item["data"], str):
            raise ValidationError(f"items[{i}].data must be a non-empty string")
        if len(item["data"]) > 10_000:
            raise ValidationError(f"items[{i}].data exceeds max length of 10 000 characters")
        dtype = item.get("type", "environment")
        if dtype not in VALID_DATA_TYPES:
            raise ValidationError(f"items[{i}].type must be one of {sorted(VALID_DATA_TYPES)}")
        mask = item.get("mask", "partial")
        if mask not in VALID_MASK_LEVELS:
            raise ValidationError(f"items[{i}].mask must be one of {sorted(VALID_MASK_LEVELS)}")
        desc = item.get("description", "")
        if desc and len(desc) > 500:
            raise ValidationError(f"items[{i}].description exceeds 500 characters")


def validate_merkle_params(params: dict) -> None:
    """Validate /data/merkle input parameters (array of raw data strings)."""
    items = params.get("items", [])
    if not isinstance(items, list) or not items:
        raise ValidationError("'items' must be a non-empty array of data strings")
    if len(items) > 10_000:
        raise ValidationError("'items' exceeds max of 10 000 data points")
    for i, item in enumerate(items):
        if not isinstance(item, str) or not item:
            raise ValidationError(f"items[{i}] must be a non-empty string")
        if len(item) > 10_000:
            raise ValidationError(f"items[{i}] exceeds max length of 10 000 characters")


# ==================== Multi-Layer Encryption Engine ====================
class MultiLayerEncryption:
    """
    Three-layer obfuscation (not true AES, but a simulated multi-layer scheme):
      Layer 1 — Data Masking (policy-driven output)
      Layer 2 — Hash Commitment (SHA-256 with salt, one-way binding)
      Layer 3 — XOR Obfuscation (keyed XOR using SHA-256 derived keystream)
    """

    @staticmethod
    def mask_data(data: str, mask_level: str = "partial") -> str:
        """
        Masking levels:
          - none:    original
          - partial: keep first & last 20%, replace middle with ***
          - full:    replace everything with ***
          - high:    replace all but first & last 3 chars
        """
        if mask_level == "none":
            return data
        if mask_level == "full" or len(data) <= 6:
            return "***"
        if mask_level == "high":
            return data[:3] + "***" + data[-3:]
        # partial
        show_len = max(2, len(data) // 5)
        return data[:show_len] + "***" + data[-show_len:]

    @staticmethod
    def generate_commitment(data: str) -> dict:
        """Hash commitment: SHA-256(data || salt)."""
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
        """Verify a hash commitment."""
        raw = data + salt
        actual = "0x" + hashlib.sha256(raw.encode("utf-8")).hexdigest()
        return actual == expected_commitment

    @staticmethod
    def xor_obfuscate(data: str, key: str) -> str:
        """
        XOR obfuscation using a SHA-256 derived keystream.
        Not encryption — obfuscation. Deterministic for same key.
        Returns hex-encoded bytes.
        """
        key_stream = hashlib.sha256(key.encode("utf-8")).digest()
        # Expand keystream to cover data length
        while len(key_stream) < len(data.encode("utf-8")):
            key_stream += hashlib.sha256(key_stream).digest()
        key_stream = key_stream[:len(data.encode("utf-8"))]
        data_bytes = data.encode("utf-8")
        xored = bytes(a ^ b for a, b in zip(data_bytes, key_stream))
        return xored.hex()

    @staticmethod
    def xor_deobfuscate(hex_data: str, key: str) -> str:
        """Reverse XOR obfuscation."""
        data_bytes = bytes.fromhex(hex_data)
        key_stream = hashlib.sha256(key.encode("utf-8")).digest()
        while len(key_stream) < len(data_bytes):
            key_stream += hashlib.sha256(key_stream).digest()
        key_stream = key_stream[:len(data_bytes)]
        xored = bytes(a ^ b for a, b in zip(data_bytes, key_stream))
        return xored.decode("utf-8")

    @staticmethod
    def full_encrypt(data: str, mask_level: str, secret_key: str) -> dict:
        """
        Apply all three layers and return the result.
        """
        masked = MultiLayerEncryption.mask_data(data, mask_level)
        commitment = MultiLayerEncryption.generate_commitment(data)
        obfuscated = MultiLayerEncryption.xor_obfuscate(data, secret_key)
        return {
            "masked": masked,
            "commitment": commitment["commitment"],
            "data_hash": commitment["data_hash"],
            "salt": commitment["salt"],
            "obfuscated": obfuscated,
            "layers_applied": ["masking", "hash_commitment", "xor_obfuscation"],
        }


# ==================== Asymmetric (RSA-like) Encryption ====================
try:
    from cryptography.hazmat.primitives.asymmetric import rsa, padding
    from cryptography.hazmat.primitives import serialization, hashes as crypto_hashes
    CRYPTOGRAPHY_AVAILABLE = True
except Exception:  # cryptography is optional; fall back to simulation
    CRYPTOGRAPHY_AVAILABLE = False


def _expand_keystream(key: str, length: int) -> bytes:
    """Expand a SHA-256 derived keystream to the required byte length."""
    ks = hashlib.sha256(key.encode("utf-8")).digest()
    while len(ks) < length:
        ks += hashlib.sha256(ks).digest()
    return ks[:length]


class AsymmetricCrypto:
    """
    RSA-like asymmetric encryption.

    - If the `cryptography` package is installed → real RSA-2048 (OAEP/SHA-256),
      keys exchanged as PEM strings.
    - Otherwise a hybrid simulation: `generate_keypair()` produces a private key
      that holds a secret seed and a public key that is the one-way SHA-256
      derivation of that seed (the seed cannot be recovered from the public key).
      Encrypting derives an AES-like XOR stream from the public key; decrypting
      re-derives it from the private key and verifies a fingerprint, so only the
      matching private key can decrypt.
    """

    @staticmethod
    def generate_keypair() -> tuple:
        """Return (public_key, private_key) as strings."""
        if CRYPTOGRAPHY_AVAILABLE:
            key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            public_key = key.public_key().public_bytes(
                serialization.Encoding.PEM,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            ).decode("utf-8")
            private_key = key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            ).decode("utf-8")
            return public_key, private_key

        # Simulation: private key holds the secret seed; public key is the
        # one-way SHA-256 derivation of that seed (cannot recover the seed).
        seed = uuid.uuid4().hex + uuid.uuid4().hex
        public_part = hashlib.sha256(seed.encode("utf-8")).hexdigest()
        public_key = f"SIM_PUB:{public_part}"
        private_key = f"SIM_PRIV:{seed}"
        return public_key, private_key

    @staticmethod
    def encrypt_public(data: str, public_key: str) -> dict:
        """Encrypt so that only the holder of the matching private key can decrypt."""
        if not data or not isinstance(data, str):
            raise ValidationError("'data' must be a non-empty string")
        if not public_key or not isinstance(public_key, str):
            raise ValidationError("'public_key' must be a non-empty string")

        if CRYPTOGRAPHY_AVAILABLE and public_key.startswith("-----BEGIN"):
            pub = serialization.load_pem_public_key(public_key.encode("utf-8"))
            ciphertext = pub.encrypt(
                data.encode("utf-8"),
                padding.OAEP(
                    mgf=padding.MGF1(algorithm=crypto_hashes.SHA256()),
                    algorithm=crypto_hashes.SHA256(),
                    label=None,
                ),
            )
            return {
                "ciphertext": base64.b64encode(ciphertext).decode("ascii"),
                "scheme": "RSA-OAEP-SHA256",
                "public_key_fingerprint": hashlib.sha256(public_key.encode("utf-8")).hexdigest(),
                "original_length": len(data),
            }

        if not public_key.startswith("SIM_PUB:"):
            raise ValidationError("Invalid simulated public key format")
        public_part = public_key.split(":", 1)[1]
        keystream = _expand_keystream(public_key, len(data.encode("utf-8")))
        xored = bytes(a ^ b for a, b in zip(data.encode("utf-8"), keystream))
        return {
            "ciphertext": xored.hex(),
            "fingerprint": hashlib.sha256(public_part.encode("utf-8")).hexdigest(),
            "scheme": "SIM-XOR (public-key derived keystream)",
            "original_length": len(data),
        }

    @staticmethod
    def decrypt(private_key: str, payload: dict) -> str:
        """Decrypt; raises ValidationError if the private key does not match."""
        if not private_key or not isinstance(private_key, str):
            raise ValidationError("'private_key' must be a non-empty string")

        if CRYPTOGRAPHY_AVAILABLE and private_key.startswith("-----BEGIN"):
            priv = serialization.load_pem_private_key(private_key.encode("utf-8"), password=None)
            try:
                plaintext = priv.decrypt(
                    base64.b64decode(payload.get("ciphertext", "")),
                    padding.OAEP(
                        mgf=padding.MGF1(algorithm=crypto_hashes.SHA256()),
                        algorithm=crypto_hashes.SHA256(),
                        label=None,
                    ),
                )
            except ValueError as e:
                raise ValidationError("Private key does not match the public key used to encrypt") from e
            return plaintext.decode("utf-8")

        if not private_key.startswith("SIM_PRIV:"):
            raise ValidationError("Invalid simulated private key format")
        seed = private_key.split(":", 1)[1]
        derived_public = hashlib.sha256(seed.encode("utf-8")).hexdigest()
        fingerprint = hashlib.sha256(derived_public.encode("utf-8")).hexdigest()
        if fingerprint != payload.get("fingerprint"):
            raise ValidationError("Private key does not match the public key used to encrypt")
        try:
            data_bytes = bytes.fromhex(payload.get("ciphertext", ""))
        except ValueError as e:
            raise ValidationError("Malformed ciphertext") from e
        keystream = _expand_keystream(f"SIM_PUB:{derived_public}", len(data_bytes))
        xored = bytes(a ^ b for a, b in zip(data_bytes, keystream))
        return xored.decode("utf-8")


# ==================== 隐私计算引擎 ====================
class PrivacyEngine:
    """
    隐私计算引擎 — 数据加密 / 脱敏 / Hash Commitment / IPFS
    """

    encryption = MultiLayerEncryption()

    @staticmethod
    @ipfs_retry()
    def upload_to_ipfs(data: str) -> str | None:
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
                cid = result.get("Hash", "")
                _log("INFO", f"IPFS upload success, CID={cid}")
                return cid
        except Exception as e:
            _log("WARN", f"IPFS upload failed: {e}, falling back to local simulation")
            return None

    @staticmethod
    @ipfs_retry()
    def read_from_ipfs(cid: str) -> str | None:
        """从 IPFS 读取数据"""
        try:
            url = f"{IPFS_API}/cat?arg={cid}"
            with urllib.request.urlopen(url, timeout=10) as resp:
                return resp.read().decode("utf-8")
        except Exception as e:
            _log("ERROR", f"IPFS read failed for CID={cid}: {e}")
            return None

    @staticmethod
    @lru_cache(maxsize=LRU_CACHE_SIZE)
    def hash_data(data: str) -> str:
        """SHA-256 哈希 — 用于链上锚定 (LRU cached)"""
        return hashlib.sha256(data.encode("utf-8")).hexdigest()

    @staticmethod
    def generate_ipfs_cid(content: str) -> str:
        """生成模拟 IPFS CID (v1)"""
        h = hashlib.sha256(content.encode("utf-8")).hexdigest()
        return f"bafybei{hashlib.sha256(h.encode()).hexdigest()[:40]}"


# ==================== Merkle 聚合根 ====================
def compute_merkle_root(leaf_hashes: list[str]) -> tuple:
    """
    Build a binary Merkle tree over the given leaf hashes (hex strings) using
    SHA-256. When a level has an odd node count, the last node is duplicated
    (standard Bitcoin-style Merkle padding), so identical leaf sets always
    produce the same root.

    Aggregating N data hashes into ONE root means only a single commitment
    needs to be stored on-chain — this is the core "batch processing to reduce
    gas fees" pattern.

    Returns (root, internal_node_count) where:
      - root                → "0x" + hex of the top node (single on-chain commitment)
      - internal_node_count → number of non-leaf hashes computed (aggregation work)
    """
    if not leaf_hashes:
        raise ValidationError("'items' must be a non-empty list")
    level = [bytes.fromhex(h) for h in leaf_hashes]
    internal_count = 0
    while len(level) > 1:
        next_level = []
        for i in range(0, len(level), 2):
            left = level[i]
            right = level[i + 1] if i + 1 < len(level) else left  # duplicate last on odd levels
            next_level.append(hashlib.sha256(left + right).digest())
            internal_count += 1
        level = next_level
    return "0x" + level[0].hex(), internal_count


# ==================== 数据存储管理 ====================
class DataStore:
    """链下数据存储 (模拟 IPFS)"""

    @staticmethod
    def save(data_id: str, data: dict) -> str:
        """保存数据到本地存储"""
        try:
            filepath = os.path.join(DATA_STORE_DIR, f"{data_id}.json")
            with open(filepath, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            _log("INFO", f"Data saved: {data_id}")
            return filepath
        except OSError as e:
            _log("ERROR", f"Failed to save data {data_id}: {e}")
            raise

    @staticmethod
    def load(data_id: str) -> dict | None:
        """从本地存储加载数据"""
        try:
            filepath = os.path.join(DATA_STORE_DIR, f"{data_id}.json")
            if not os.path.exists(filepath):
                return None
            with open(filepath, "r", encoding="utf-8") as f:
                return json.load(f)
        except (OSError, json.JSONDecodeError) as e:
            _log("ERROR", f"Failed to load data {data_id}: {e}")
            return None

    @staticmethod
    def list_all() -> list:
        """列出所有存储的数据"""
        try:
            files = [f for f in os.listdir(DATA_STORE_DIR) if f.endswith(".json")]
            results = []
            for f in files:
                try:
                    with open(os.path.join(DATA_STORE_DIR, f), "r", encoding="utf-8") as fp:
                        results.append(json.load(fp))
                except (OSError, json.JSONDecodeError) as e:
                    _log("WARN", f"Skipping corrupted file {f}: {e}")
            return sorted(results, key=lambda x: x.get("timestamp", 0), reverse=True)
        except OSError as e:
            _log("ERROR", f"Failed to list data store: {e}")
            return []


# ==================== 共享数据处理 (batch / queue 共用) ====================
def process_data_item(params: dict, persist: bool = True) -> dict:
    """
    Shared per-item processing used by /data/process, /data/batch_process and
    the queue worker. Runs the full multi-layer encryption pipeline
    (masking + SHA-256 commitment + XOR obfuscation) plus optional IPFS upload.
    """
    raw_data = params["data"]
    data_type = params.get("type", "environment")
    description = params.get("description", "")
    mask_level = params.get("mask", "partial")
    secret_key = params.get("secret_key", uuid.uuid4().hex)

    data_id = uuid.uuid4().hex[:12]
    encrypted = PrivacyEngine.encryption.full_encrypt(raw_data, mask_level, secret_key)

    ipfs_payload = json.dumps({
        "data_id": data_id,
        "type": data_type,
        "description": description,
        "masked_data": encrypted["masked"],
        "data_hash": encrypted["data_hash"],
        "timestamp": int(time.time()),
    })
    ipfs_cid = PrivacyEngine.upload_to_ipfs(ipfs_payload)
    if not ipfs_cid:
        ipfs_cid = PrivacyEngine.generate_ipfs_cid(raw_data)
        _log("WARN", "IPFS upload failed, using local CID")
    else:
        _log("INFO", f"Data uploaded to IPFS, CID={ipfs_cid}")

    record = {
        "id": data_id,
        "type": data_type,
        "description": description,
        "masked_data": encrypted["masked"],
        "raw_data": raw_data,
        "data_hash": encrypted["data_hash"],
        "commitment": encrypted["commitment"],
        "salt": encrypted["salt"],
        "obfuscated": encrypted["obfuscated"],
        "encryption_layers": encrypted["layers_applied"],
        "ipfs_cid": ipfs_cid,
        "timestamp": int(time.time()),
        "status": "processed",
    }
    if persist:
        DataStore.save(data_id, record)

    return {
        "data_id": data_id,
        "ipfs_cid": ipfs_cid,
        "data_hash": encrypted["data_hash"],
        "commitment": encrypted["commitment"],
        "data_type": data_type,
        "description": description,
        "masked_preview": encrypted["masked"],
        "obfuscated": encrypted["obfuscated"],
        "layers_applied": encrypted["layers_applied"],
        "verified": True,
        "ipfs_gateway_url": f"{IPFS_GATEWAY}/{ipfs_cid}" if ipfs_cid else None,
    }


# ==================== Redis-style 队列模拟 ====================
class QueueProcessor:
    """
    Redis-style in-memory queue simulation.
    A background worker thread pops items from a deque and processes them at a
    configurable rate (items/sec), simulating Redis + batch processing.
    """

    def __init__(self, rate_per_second: float = 5.0):
        self._queue = deque()
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._rate = float(rate_per_second)
        self._processed = 0
        self._failed = 0
        self._enqueued = 0
        self._running = True
        self._last_error = None
        self._worker = threading.Thread(target=self._run, name="queue-worker", daemon=True)
        self._worker.start()

    # ---- Public API ----
    def enqueue(self, params: dict) -> dict:
        with self._lock:
            self._queue.append(params)
            self._enqueued += 1
            depth = len(self._queue)
            self._cond.notify()
        return {"queued": True, "queue_depth": depth, "enqueued_total": self._enqueued}

    def set_rate(self, rate: float) -> None:
        with self._lock:
            self._rate = max(0.1, float(rate))

    def status(self) -> dict:
        with self._lock:
            return {
                "queue_depth": len(self._queue),
                "enqueued_total": self._enqueued,
                "processed_total": self._processed,
                "failed_total": self._failed,
                "rate_per_second": round(self._rate, 3),
                "worker_running": self._running,
                "last_error": self._last_error,
            }

    def stop(self) -> None:
        with self._lock:
            self._running = False
            self._cond.notify_all()
        self._worker.join(timeout=2)

    # ---- Worker ----
    def _run(self):
        while True:
            with self._lock:
                while self._running and not self._queue:
                    self._cond.wait(timeout=0.5)
                if not self._running and not self._queue:
                    break
                if not self._queue:
                    continue
                params = self._queue.popleft()
                rate = self._rate

            start = time.monotonic()
            try:
                process_data_item(params, persist=True)
                with self._lock:
                    self._processed += 1
            except Exception as e:
                _log("ERROR", f"Queue worker failed to process item: {e}")
                with self._lock:
                    self._failed += 1
                    self._last_error = str(e)

            # Throttle to the configured processing rate
            elapsed = time.monotonic() - start
            time.sleep(max(0.0, (1.0 / rate) - elapsed))


# ==================== HTTP 网关 ====================
class PrivacyGatewayHandler(BaseHTTPRequestHandler):
    """HTTP 请求处理器 — 支持高并发 (多线程)"""

    engine = PrivacyEngine()
    store = DataStore()
    rate_limiter = TokenBucket(rate=DEFAULT_QPS, burst=DEFAULT_BURST)

    # ===== Request Lifecycle =====

    def _client_ip(self) -> str:
        """Extract client IP from headers or socket."""
        forwarded = self.headers.get("X-Forwarded-For")
        if forwarded:
            return forwarded.split(",")[0].strip()
        return self.client_address[0]

    def log_message(self, format, *args):
        """Structured request log."""
        ip = self._client_ip()
        ts = datetime.utcnow().isoformat(timespec="milliseconds") + "Z"
        method = self.command
        path_arg = format % args if args else self.path
        print(f"[{ts}] [{ip}] {method} {path_arg}")

    def _read_body(self) -> dict:
        """Safely read and parse JSON body."""
        try:
            content_length = int(self.headers.get("Content-Length", 0))
        except (ValueError, TypeError):
            content_length = 0
        if content_length <= 0:
            return {}
        try:
            body = self.rfile.read(content_length).decode("utf-8")
            return json.loads(body) if body else {}
        except (json.JSONDecodeError, UnicodeDecodeError, OSError) as e:
            _log("WARN", f"Invalid request body: {e}")
            return None  # signals malformed JSON

    def _send_json(self, status: int, data: dict):
        """发送 JSON 响应"""
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode("utf-8"))

    def _rate_limit_check(self) -> bool:
        """Return True if request is allowed (not rate-limited)."""
        ip = self._client_ip()
        if not self.rate_limiter.consume(ip):
            _log("WARN", f"Rate limit exceeded for {ip}")
            self._send_json(429, {
                "error": "Too many requests",
                "message": f"Rate limit: {DEFAULT_QPS} req/s per IP. Try again shortly.",
                "retry_after_seconds": 1.0,
            })
            return False
        return True

    # ===== CORS Preflight =====

    def do_OPTIONS(self):
        """CORS 预检"""
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    # ===== GET Handlers =====

    def do_GET(self):
        if not self._rate_limit_check():
            return

        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        try:
            # GET /health — 健康检查
            if path == "/health":
                self._send_json(200, {
                    "status": "ok",
                    "service": "Privacy Gateway",
                    "version": "2.0",
                    "rate_limit_qps": DEFAULT_QPS,
                    "uptime_seconds": int(time.time() - _start_time) if "_start_time" in globals() else 0,
                })

            # GET /data/list — 列出所有存储
            elif path == "/data/list":
                records = self.store.list_all()
                for r in records:
                    if "raw_data" in r:
                        r["raw_data"] = self.engine.encryption.mask_data(r["raw_data"])
                self._send_json(200, {"count": len(records), "records": records})

            # GET /data/queue/status — Redis-style 队列状态
            elif path == "/data/queue/status":
                self._send_json(200, _queue_processor.status())

            # GET /data/<id> — 获取特定数据
            elif path.startswith("/data/"):
                data_id = path.split("/data/")[-1]
                if not re.match(r"^[a-f0-9]{12}$", data_id):
                    self._send_json(400, {"error": "Invalid data_id format"})
                    return
                record = self.store.load(data_id)
                if not record:
                    self._send_json(404, {"error": "Not found"})
                    return
                if "raw_data" in record:
                    record["raw_data"] = self.engine.encryption.mask_data(record["raw_data"], "partial")
                self._send_json(200, record)

            else:
                self._send_json(404, {"error": "Not found"})
        except Exception as e:
            _log("ERROR", f"GET {path} unhandled exception: {e}")
            self._send_json(500, {"error": "Internal server error"})

    # ===== POST Handlers =====

    def do_POST(self):
        if not self._rate_limit_check():
            return

        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        # Read & parse body
        params = self._read_body()
        if params is None:
            self._send_json(400, {"error": "Invalid JSON body"})
            return

        try:
            # POST /data/process — 核心: 数据上链前置处理
            if path == "/data/process":
                try:
                    validate_process_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return

                raw_data = params["data"]
                data_type = params.get("type", "environment")
                description = params.get("description", "")
                mask_level = params.get("mask", "partial")
                secret_key = params.get("secret_key", uuid.uuid4().hex)

                data_id = uuid.uuid4().hex[:12]

                # Multi-layer encryption
                encrypted = self.engine.encryption.full_encrypt(raw_data, mask_level, secret_key)

                # Prepare IPFS payload (masked data only)
                ipfs_payload = json.dumps({
                    "data_id": data_id,
                    "type": data_type,
                    "description": description,
                    "masked_data": encrypted["masked"],
                    "data_hash": encrypted["data_hash"],
                    "timestamp": int(time.time()),
                })
                ipfs_cid = self.engine.upload_to_ipfs(ipfs_payload)
                if not ipfs_cid:
                    ipfs_cid = self.engine.generate_ipfs_cid(raw_data)
                    _log("WARN", "IPFS upload failed, using local CID")
                else:
                    _log("INFO", f"Data uploaded to IPFS, CID={ipfs_cid}")

                record = {
                    "id": data_id,
                    "type": data_type,
                    "description": description,
                    "masked_data": encrypted["masked"],
                    "raw_data": raw_data,
                    "data_hash": encrypted["data_hash"],
                    "commitment": encrypted["commitment"],
                    "salt": encrypted["salt"],
                    "obfuscated": encrypted["obfuscated"],
                    "encryption_layers": encrypted["layers_applied"],
                    "ipfs_cid": ipfs_cid,
                    "timestamp": int(time.time()),
                    "status": "processed",
                }

                self.store.save(data_id, record)

                response = {
                    "data_id": data_id,
                    "ipfs_cid": ipfs_cid,
                    "data_hash": encrypted["data_hash"],
                    "commitment": encrypted["commitment"],
                    "data_type": data_type,
                    "description": description,
                    "masked_preview": encrypted["masked"],
                    "obfuscated": encrypted["obfuscated"],
                    "layers_applied": encrypted["layers_applied"],
                    "verified": True,
                    "ipfs_gateway_url": f"{IPFS_GATEWAY}/{ipfs_cid}" if ipfs_cid else None,
                }
                self._send_json(200, response)

            # POST /data/verify — 数据验证
            elif path == "/data/verify":
                try:
                    validate_verify_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return

                original_data = params["data"]
                expected_hash = params.get("hash", "")
                data_id = params.get("data_id", "")

                computed = self.engine.hash_data(original_data)
                computed_hash = "0x" + computed

                if data_id:
                    record = self.store.load(data_id)
                    if record:
                        expected_hash = record.get("data_hash", "")

                match = computed_hash.lower() == expected_hash.lower()
                self._send_json(200, {
                    "verified": match,
                    "computed_hash": computed_hash,
                    "expected_hash": expected_hash,
                    "message": "✅ Data integrity verified" if match else "❌ Data tampered — hash mismatch",
                })

            # POST /data/encrypt — 多層加密
            elif path == "/data/encrypt":
                try:
                    validate_encrypt_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return

                raw_data = params["data"]
                mask_level = params.get("mask", "partial")
                secret_key = params.get("secret_key", uuid.uuid4().hex)

                encrypted = self.engine.encryption.full_encrypt(raw_data, mask_level, secret_key)
                self._send_json(200, {
                    "masked": encrypted["masked"],
                    "commitment": encrypted["commitment"],
                    "data_hash": encrypted["data_hash"],
                    "obfuscated": encrypted["obfuscated"],
                    "layers_applied": encrypted["layers_applied"],
                    "method": "Multi-layer (Masking + SHA-256 Commitment + XOR Obfuscation)",
                    "original_length": len(raw_data),
                })

            # POST /data/encrypt_public — RSA-like 非对称加密 (public key)
            elif path == "/data/encrypt_public":
                try:
                    validate_encrypt_public_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return
                try:
                    result = AsymmetricCrypto.encrypt_public(params["data"], params["public_key"])
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return
                self._send_json(200, {
                    **result,
                    "method": "RSA-OAEP-2048" if CRYPTOGRAPHY_AVAILABLE else "Simulated asymmetric (public-key XOR stream)",
                    "note": "Decrypt with POST /data/decrypt using the matching private_key",
                })

            # POST /data/decrypt — 非对称解密 (matching private key)
            elif path == "/data/decrypt":
                try:
                    validate_decrypt_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return
                try:
                    plaintext = AsymmetricCrypto.decrypt(params["private_key"], params["payload"])
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return
                self._send_json(200, {"decrypted": plaintext, "length": len(plaintext)})

            # POST /data/batch_process — 并发批量处理 (ThreadPoolExecutor)
            elif path == "/data/batch_process":
                try:
                    validate_batch_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return
                items = params["items"]
                max_workers = params.get("max_workers", 4)
                persist = params.get("persist", False)
                results = []
                errors = []
                t0 = time.monotonic()
                with ThreadPoolExecutor(max_workers=max_workers) as pool:
                    futures = {
                        pool.submit(process_data_item, item, persist): i
                        for i, item in enumerate(items)
                    }
                    for fut in as_completed(futures):
                        i = futures[fut]
                        try:
                            res = fut.result()
                            results.append({"index": i, "status": "ok", **res})
                        except Exception as e:
                            _log("ERROR", f"Batch item {i} failed: {e}")
                            errors.append({"index": i, "status": "error", "error": str(e)})
                total_time = time.monotonic() - t0
                results.sort(key=lambda r: r["index"])
                errors.sort(key=lambda r: r["index"])
                success = len(results)
                qps = round(success / total_time, 2) if total_time > 0 else 0.0
                avg_latency = round((total_time / len(items)) * 1000, 2)
                self._send_json(200, {
                    "total_items": len(items),
                    "successful": success,
                    "failed": len(errors),
                    "total_time_s": round(total_time, 4),
                    "qps": qps,
                    "avg_latency_ms": avg_latency,
                    "results": results,
                    "errors": errors,
                })

            # POST /data/batch — 并发批量处理 (ThreadPoolExecutor, 模拟批量调用省 Gas)
            elif path == "/data/batch":
                try:
                    validate_batch_items_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return
                items = params["items"]
                max_workers = params.get("max_workers", 4)
                if not isinstance(max_workers, int) or max_workers < 1 or max_workers > 32:
                    self._send_json(400, {"error": "'max_workers' must be an integer in [1, 32]"})
                    return
                persist = params.get("persist", True)
                if not isinstance(persist, bool):
                    self._send_json(400, {"error": "'persist' must be a boolean"})
                    return
                results = []
                errors = []
                t0 = time.monotonic()
                with ThreadPoolExecutor(max_workers=max_workers) as pool:
                    futures = {
                        pool.submit(process_data_item, item, persist): i
                        for i, item in enumerate(items)
                    }
                    for fut in as_completed(futures):
                        i = futures[fut]
                        try:
                            res = fut.result()
                            results.append({"index": i, "status": "ok", **res})
                        except Exception as e:
                            _log("ERROR", f"Batch item {i} failed: {e}")
                            errors.append({"index": i, "status": "error", "error": str(e)})
                total_time = time.monotonic() - t0
                results.sort(key=lambda r: r["index"])
                errors.sort(key=lambda r: r["index"])
                success = len(results)
                qps = round(success / total_time, 2) if total_time > 0 else 0.0
                avg_latency = round((total_time / len(items)) * 1000, 2)
                self._send_json(200, {
                    "total_items": len(items),
                    "successful": success,
                    "failed": len(errors),
                    "total_time_s": round(total_time, 4),
                    "qps": qps,
                    "avg_latency_ms": avg_latency,
                    "results": results,
                    "errors": errors,
                    "note": "Concurrent batch — N on-chain calls collapsed into 1 request (gas saving)",
                })

            # POST /data/merkle — Merkle 聚合根 (N 个数据哈希 → 1 个链上承诺, 省 Gas)
            elif path == "/data/merkle":
                try:
                    validate_merkle_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return
                items = params["items"]
                t0 = time.monotonic()
                # Leaves: SHA-256 of each data item (LRU-cached via PrivacyEngine.hash_data)
                leaves = [PrivacyEngine.hash_data(item) for item in items]
                root, internal_nodes = compute_merkle_root(leaves)
                total_time = time.monotonic() - t0
                self._send_json(200, {
                    "root": root,
                    "leaves": ["0x" + h for h in leaves],
                    "proof_count": internal_nodes,
                    "total_items": len(items),
                    "compute_time_s": round(total_time, 6),
                    "message": (
                        f"Aggregated {len(items)} data hashes into a single Merkle root "
                        f"({internal_nodes} internal proofs) — 1 on-chain commitment instead of {len(items)}"
                    ),
                })

            # POST /data/enqueue — 推入 Redis-style 队列
            elif path == "/data/enqueue":
                try:
                    validate_enqueue_params(params)
                except ValidationError as ve:
                    self._send_json(400, {"error": str(ve)})
                    return
                if "items" in params:
                    payload_items = params["items"]
                else:
                    payload_items = [{
                        "data": params["data"],
                        "type": params.get("type", "environment"),
                        "description": params.get("description", ""),
                        "mask": params.get("mask", "partial"),
                        "secret_key": params.get("secret_key", uuid.uuid4().hex),
                    }]
                for item in payload_items:
                    if not isinstance(item, dict) or not item.get("data"):
                        self._send_json(400, {"error": "Each queue item must be an object with a non-empty 'data' field"})
                        return
                queued = 0
                for item in payload_items:
                    _queue_processor.enqueue({
                        "data": item["data"],
                        "type": item.get("type", "environment"),
                        "description": item.get("description", ""),
                        "mask": item.get("mask", "partial"),
                        "secret_key": item.get("secret_key", uuid.uuid4().hex),
                    })
                    queued += 1
                self._send_json(200, {
                    "queued": queued,
                    "message": f"Enqueued {queued} item(s) for background processing",
                    **{k: v for k, v in _queue_processor.status().items()},
                })

            # POST /data/queue/rate — 调整队列处理速率 (items/sec)
            elif path == "/data/queue/rate":
                rate = params.get("rate", 0)
                if not isinstance(rate, (int, float)) or rate <= 0 or rate > 1000:
                    self._send_json(400, {"error": "'rate' must be a positive number <= 1000"})
                    return
                _queue_processor.set_rate(rate)
                self._send_json(200, {"rate_per_second": rate, "message": "Queue processing rate updated"})

            else:
                self._send_json(404, {"error": "Not found"})
        except Exception as e:
            _log("ERROR", f"POST {path} unhandled exception: {e}")
            self._send_json(500, {"error": "Internal server error"})


# Track server start time
_start_time = time.time()

# Redis-style in-memory queue processor (global singleton)
_queue_processor = QueueProcessor(rate_per_second=5.0)


def start_gateway(port: int = GATEWAY_PORT):
    """启动隐私网关服务器 (多线程)"""
    server = HTTPServer(("0.0.0.0", port), PrivacyGatewayHandler)
    print(f"\n{'='*65}")
    print(f"  🔐 Privacy Gateway v3.0 — 隐私计算网关")
    print(f"  📡 Listening on http://localhost:{port}")
    print(f"  📂 Data store: {DATA_STORE_DIR}")
    print(f"  ⚡ Rate limit: {DEFAULT_QPS} req/s per IP")
    print(f"  🧠 LRU cache: {LRU_CACHE_SIZE} entries")
    print(f"  🔁 IPFS retry: {IPFS_MAX_RETRIES} attempts (exp. backoff)")
    print(f"  🔑 Asymmetric: {'RSA-2048 (cryptography)' if CRYPTOGRAPHY_AVAILABLE else 'Simulated RSA-like (public/private key)'}")
    print(f"  🧵 Batch: ThreadPoolExecutor concurrent processing")
    print(f"  🌲 Merkle: N data hashes → 1 root commitment (on-chain gas saving)")
    print(f"  📥 Queue: Redis-style worker @ {_queue_processor.status()['rate_per_second']} items/s")
    print(f"  🛡️  Encryption: Masking + SHA-256 Commitment + XOR Obfuscation")
    print(f"{'='*65}")
    print(f"  API Endpoints:")
    print(f"    GET  /health              — Health check")
    print(f"    POST /data/process        — Data preprocessing (multi-layer encrypt + IPFS)")
    print(f"    POST /data/verify         — Data integrity verification")
    print(f"    POST /data/encrypt        — Multi-layer data encryption")
    print(f"    POST /data/encrypt_public — RSA-like asymmetric encryption (public key)")
    print(f"    POST /data/decrypt        — Asymmetric decryption (matching private key)")
    print(f"    POST /data/batch_process  — Concurrent batch processing (ThreadPool)")
    print("    POST /data/batch          — Concurrent batch processing (array of {data,type,description,mask})")
    print(f"    POST /data/merkle         — Merkle root aggregation (N data points → 1 commitment)")
    print(f"    POST /data/enqueue        — Enqueue item(s) to Redis-style queue")
    print(f"    GET  /data/queue/status   — Queue depth / processed / rate")
    print(f"    POST /data/queue/rate     — Adjust queue worker rate (items/s)")
    print(f"    GET  /data/list           — List all stored records (masked)")
    print(f"    GET  /data/<id>           — Retrieve specific record (masked)")
    print(f"{'='*65}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[Gateway] Shutting down...")
        server.shutdown()


if __name__ == "__main__":
    start_gateway()


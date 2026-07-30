"""
Privacy Gateway — Concurrent Benchmark Suite
=============================================
Tests QPS under concurrent load (100, 500, 1000 concurrent requests)
against all POST endpoints of the gateway.

Usage:
    python benchmark.py              # runs all concurrency levels
    python benchmark.py --qps-only   # only POST /data/process, 1000 conn

Requires the gateway to be running on http://localhost:9000
"""

import json
import time
import sys
import threading
import urllib.request
import urllib.error
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor, as_completed

# ==================== Configuration ====================
GATEWAY_URL = "http://localhost:9000"
CONCURRENCY_LEVELS = [100, 500, 1000]
REQUEST_TIMEOUT = 30  # seconds per request

# Test payloads
PROCESS_PAYLOAD = json.dumps({
    "data": "sensor-A42: temperature=23.7, humidity=68%, pm2.5=12",
    "type": "environment",
    "description": "Benchmark test payload",
    "mask": "partial",
}).encode("utf-8")

VERIFY_PAYLOAD = json.dumps({
    "data": "benchmark-verify-data-001",
    "hash": "0x" + "a" * 64,
}).encode("utf-8")

ENCRYPT_PAYLOAD = json.dumps({
    "data": "sensitive-benchmark-payload-" * 10,
    "mask": "partial",
}).encode("utf-8")

HEADERS = {"Content-Type": "application/json"}


# ==================== Helpers ====================
def _ts() -> str:
    return datetime.utcnow().isoformat(timespec="milliseconds") + "Z"


def make_request(endpoint: str, payload: bytes) -> dict:
    """Send a single POST request and return timing info."""
    start = time.perf_counter()
    try:
        req = urllib.request.Request(
            f"{GATEWAY_URL}{endpoint}",
            data=payload,
            headers=HEADERS,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
            body = resp.read().decode("utf-8")
            status = resp.status
        elapsed = time.perf_counter() - start
        return {"ok": True, "status": status, "elapsed": elapsed, "error": None}
    except Exception as e:
        elapsed = time.perf_counter() - start
        return {"ok": False, "status": None, "elapsed": elapsed, "error": str(e)}


def run_benchmark(endpoint: str, payload: bytes, concurrency: int, label: str) -> dict:
    """Run a benchmark at a given concurrency level."""
    print(f"\n  [{_ts()}] ▶ {label} — concurrency={concurrency}")

    results = []
    successes = 0
    failures = 0
    total_time = 0.0

    with ThreadPoolExecutor(max_workers=concurrency) as executor:
        futures = [executor.submit(make_request, endpoint, payload) for _ in range(concurrency)]
        for f in as_completed(futures):
            r = f.result()
            results.append(r)
            if r["ok"]:
                successes += 1
                total_time += r["elapsed"]
            else:
                failures += 1

    # Sort by elapsed for percentile calc
    elapsed_list = sorted([r["elapsed"] for r in results if r["ok"]])
    n_ok = len(elapsed_list)

    stats = {
        "endpoint": endpoint,
        "label": label,
        "concurrency": concurrency,
        "total_requests": concurrency,
        "successes": successes,
        "failures": failures,
        "total_time_sum": round(total_time, 3),
    }

    if n_ok > 0:
        stats["avg_latency_ms"] = round(sum(elapsed_list) / n_ok * 1000, 2)
        stats["min_latency_ms"] = round(elapsed_list[0] * 1000, 2)
        stats["max_latency_ms"] = round(elapsed_list[-1] * 1000, 2)
        stats["p50_latency_ms"] = round(elapsed_list[n_ok // 2] * 1000, 2)
        stats["p90_latency_ms"] = round(elapsed_list[int(n_ok * 0.90)] * 1000, 2)
        stats["p99_latency_ms"] = round(elapsed_list[int(n_ok * 0.99)] * 1000, 2)
        stats["effective_qps"] = round(concurrency / total_time, 2) if total_time > 0 else 0
    else:
        stats["avg_latency_ms"] = 0
        stats["min_latency_ms"] = 0
        stats["max_latency_ms"] = 0
        stats["p50_latency_ms"] = 0
        stats["p90_latency_ms"] = 0
        stats["p99_latency_ms"] = 0
        stats["effective_qps"] = 0

    # Print summary inline
    print(f"  [{_ts()}] ✓ {label} @ concurrency={concurrency}: "
          f"{successes}/{concurrency} ok, "
          f"avg={stats['avg_latency_ms']}ms, "
          f"p90={stats['p90_latency_ms']}ms, "
          f"p99={stats['p99_latency_ms']}ms, "
          f"QPS={stats['effective_qps']}")

    return stats


def print_report(all_stats: list[dict]):
    """Pretty-print the full benchmark report."""
    divider = "=" * 85
    print(f"\n\n{divider}")
    print(f"  PRIVACY GATEWAY — BENCHMARK REPORT")
    print(f"  Generated: {_ts()}")
    print(f"  Target:    {GATEWAY_URL}")
    print(f"{divider}")
    print(f"  {'Endpoint':<25} {'Concurrency':<12} {'Success':<8} {'Avg(ms)':<10} "
          f"{'P90(ms)':<10} {'P99(ms)':<10} {'QPS':<10}")
    print(f"{'-'*85}")

    for s in all_stats:
        print(f"  {s['label']:<25} {s['concurrency']:<12} "
              f"{s['successes']}/{s['total_requests']:<4} "
              f"{s['avg_latency_ms']:<10} {s['p90_latency_ms']:<10} "
              f"{s['p99_latency_ms']:<10} {s['effective_qps']:<10}")

    print(f"{divider}")

    # Save to JSON log
    log_path = "benchmark_results.json"
    with open(log_path, "w", encoding="utf-8") as f:
        json.dump({
            "timestamp": _ts(),
            "target": GATEWAY_URL,
            "results": all_stats,
        }, f, indent=2)
    print(f"  Full results saved to: {log_path}")
    print(f"{divider}\n")


# ==================== Main ====================
def main():
    print(f"\n{'='*85}")
    print(f"  Privacy Gateway — Concurrent Benchmark Suite")
    print(f"  Target: {GATEWAY_URL}")
    print(f"  Concurrency levels: {CONCURRENCY_LEVELS}")
    print(f"{'='*85}\n")

    # Health check first
    try:
        req = urllib.request.Request(f"{GATEWAY_URL}/health")
        with urllib.request.urlopen(req, timeout=5) as resp:
            health = json.loads(resp.read().decode())
            print(f"  ✅ Gateway health: {json.dumps(health)}")
    except Exception as e:
        print(f"  ❌ Gateway not reachable at {GATEWAY_URL}: {e}")
        print(f"     Start the gateway first:  python gateway.py")
        sys.exit(1)

    all_stats = []

    # ----- POST /data/process -----
    print(f"\n  {'─'*75}")
    print(f"  📦 POST /data/process (multi-layer encrypt + IPFS)")
    print(f"  {'─'*75}")
    for c in CONCURRENCY_LEVELS:
        stats = run_benchmark("/data/process", PROCESS_PAYLOAD, c, "/data/process")
        all_stats.append(stats)

    # ----- POST /data/verify -----
    print(f"\n  {'─'*75}")
    print(f"  🔍 POST /data/verify (hash verification)")
    print(f"  {'─'*75}")
    for c in CONCURRENCY_LEVELS:
        stats = run_benchmark("/data/verify", VERIFY_PAYLOAD, c, "/data/verify")
        all_stats.append(stats)

    # ----- POST /data/encrypt -----
    print(f"\n  {'─'*75}")
    print(f"  🛡️  POST /data/encrypt (multi-layer encryption)")
    print(f"  {'─'*75}")
    for c in CONCURRENCY_LEVELS:
        stats = run_benchmark("/data/encrypt", ENCRYPT_PAYLOAD, c, "/data/encrypt")
        all_stats.append(stats)

    # ----- Report -----
    print_report(all_stats)


if __name__ == "__main__":
    main()
        d = {
            "data": TEST_DATA["data"].replace("{n}", str(i)),
            "type": TEST_DATA["type"],
            "description": TEST_DATA["description"].replace("{n}", str(i)),
            "mask": TEST_DATA["mask"],
        }
        datasets.append(d)

    start_time = time.time()
    results = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as executor:
        futures = [executor.submit(send_request, d) for d in datasets]
        for f in concurrent.futures.as_completed(futures):
            results.append(f.result())

    total_time = time.time() - start_time
    successes = [r for r in results if r["success"]]
    failures = [r for r in results if not r["success"]]
    times = [r["time"] for r in successes]

    print(f"\n  📊 压测结果:")
    print(f"  ─────────────────────────────────────")
    print(f"  总请求数:    {total_requests}")
    print(f"  成功:        {len(successes)} ({100*len(successes)/total_requests:.1f}%)")
    print(f"  失败:        {len(failures)} ({100*len(failures)/total_requests:.1f}%)")
    print(f"  总耗时:      {total_time:.2f}s")
    print(f"  吞吐量:      {total_requests/total_time:.1f} req/s")
    print(f"  ─────────────────────────────────────")
    if times:
        print(f"  平均响应时间: {statistics.mean(times)*1000:.1f} ms")
        print(f"  中位数时间:   {statistics.median(times)*1000:.1f} ms")
        print(f"  最小:         {min(times)*1000:.1f} ms")
        print(f"  最大:         {max(times)*1000:.1f} ms")
        if len(times) > 1:
            print(f"  P95:          {sorted(times)[int(len(times)*0.95)]*1000:.1f} ms")
            print(f"  P99:          {sorted(times)[int(len(times)*0.99)]*1000:.1f} ms")

    if failures:
        print(f"\n  ⚠️  失败请求 (前5条):")
        for f in failures[:5]:
            print(f"     {f.get('error', 'unknown')}")

    return {
        "concurrency": concurrency,
        "total": total_requests,
        "success": len(successes),
        "fail": len(failures),
        "total_time_s": total_time,
        "throughput_rps": total_requests / total_time if total_time > 0 else 0,
        "avg_ms": statistics.mean(times) * 1000 if times else 0,
        "median_ms": statistics.median(times) * 1000 if times else 0,
        "p95_ms": sorted(times)[int(len(times) * 0.95)] * 1000 if len(times) > 1 else 0,
        "p99_ms": sorted(times)[int(len(times) * 0.99)] * 1000 if len(times) > 1 else 0,
        "min_ms": min(times) * 1000 if times else 0,
        "max_ms": max(times) * 1000 if times else 0,
    }


def main():
    print("╔══════════════════════════════════════════════════════╗")
    print("║   🔐 SmartCity DApp — 隐私网关并发压力测试          ║")
    print("║   Privacy Gateway Concurrency Benchmark             ║")
    print("╚══════════════════════════════════════════════════════╝")

    # 健康检查
    try:
        with urllib.request.urlopen(f"{GATEWAY_URL}/health", timeout=5) as resp:
            health = json.loads(resp.read())
            print(f"\n  网关状态: {health['status']} (v{health['version']})")
    except Exception as e:
        print(f"\n  ❌ 网关未启动: {e}")
        print("  请先运行: python privacy_gateway/gateway.py")
        sys.exit(1)

    all_results = []

    # 逐步增加并发
    for (concurrency, total) in [(10, 50), (50, 100), (100, 200)]:
        try:
            r = run_benchmark(concurrency, total)
            all_results.append(r)
        except Exception as e:
            print(f"  ❌ 压测失败: {e}")

    # 汇总报告
    print(f"\n\n{'='*70}")
    print(f"  📋 综合压测报告")
    print(f"{'='*70}")
    print(f"  {'并发数':<8} {'请求数':<8} {'成功率':<10} {'吞吐量':<12} {'平均延迟':<12} {'P95':<10} {'P99':<10}")
    print(f"  {'-'*70}")
    for r in all_results:
        print(f"  {r['concurrency']:<8} {r['total']:<8} {100*r['success']/r['total']:.0f}%{'':>7}"
              f"{r['throughput_rps']:<8.1f} req/s  {r['avg_ms']:<8.1f} ms  "
              f"{r['p95_ms']:<6.1f} ms  {r['p99_ms']:<6.1f} ms")

    print(f"\n  ✅ 压测完成 — 隐私网关支持 {all_results[-1]['concurrency'] if all_results else 'N/A'} 并发")
    print(f"{'='*70}\n")

    # 保存结果
    report = {
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "gateway_version": "1.0",
        "results": [{k: v for k, v in r.items()} for r in all_results],
    }
    with open("docs/benchmark_results.json", "w") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
    print("  📄 压测结果已保存: docs/benchmark_results.json")


if __name__ == "__main__":
    main()

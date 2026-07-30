"""
真实数据批量导入脚本
Real Data Batch Import Script

用法:
  python import_real_data.py --csv data.csv          # 从 CSV 导入
  python import_real_data.py --json data.json        # 从 JSON 导入
  python import_real_data.py --example               # 生成示例 CSV

数据格式 (CSV):
  name,value,type
  北京碳排放,2026Q3减排15000吨CO2,carbon
  上海PM2.5,35μg/m³,air_quality
  深圳水质,pH=7.2 COD=15mg/L,water_quality
"""

import json
import csv
import sys
import urllib.request
import time

GATEWAY = "http://127.0.0.1:9000"

def send_to_gateway(data: dict) -> dict:
    """发送数据到隐私网关"""
    body = json.dumps(data).encode("utf-8")
    req = urllib.request.Request(
        f"{GATEWAY}/data/process",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read())

def import_from_csv(csv_path: str):
    """从 CSV 文件批量导入"""
    print(f"\n📄 从 CSV 导入: {csv_path}\n")
    success = 0
    
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for i, row in enumerate(reader):
            try:
                payload = {
                    "data": row.get("value", ""),
                    "type": row.get("type", "carbon"),
                    "description": row.get("name", f"record-{i}"),
                    "mask": "partial",
                }
                result = send_to_gateway(payload)
                if result.get("verified"):
                    print(f"  ✅ [{i+1}] {row.get('name','?')}: CID={result['ipfs_cid'][:20]}... hash={result['data_hash'][:16]}...")
                    success += 1
                else:
                    print(f"  ❌ [{i+1}] {row.get('name','?')}: {result.get('error','unknown')}")
            except Exception as e:
                print(f"  ❌ [{i+1}] 失败: {e}")
            time.sleep(0.1)  # 避免压爆网关
    
    print(f"\n✅ 导入完成: {success}/{i+1} 成功")

def import_from_json(json_path: str):
    """从 JSON 文件批量导入"""
    print(f"\n📄 从 JSON 导入: {json_path}\n")
    
    with open(json_path, "r", encoding="utf-8") as f:
        records = json.load(f)
    
    success = 0
    for i, record in enumerate(records):
        try:
            payload = {
                "data": record.get("value", ""),
                "type": record.get("type", "carbon"),
                "description": record.get("name", f"record-{i}"),
                "mask": record.get("mask", "partial"),
            }
            result = send_to_gateway(payload)
            if result.get("verified"):
                print(f"  ✅ [{i+1}] {record.get('name','?')}: CID={result['ipfs_cid'][:20]}...")
                success += 1
            else:
                print(f"  ❌ [{i+1}] {record.get('name','?')}: {result.get('error','unknown')}")
        except Exception as e:
            print(f"  ❌ [{i+1}] 失败: {e}")
        time.sleep(0.1)
    
    print(f"\n✅ 导入完成: {success}/{len(records)} 成功")

def generate_example_csv():
    """生成示例 CSV 文件"""
    path = "sample_data.csv"
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["name", "value", "type"])
        writer.writerow(["北京碳排放", "2026Q3减排15000吨CO2", "carbon"])
        writer.writerow(["上海PM2.5", "35μg/m³", "air_quality"])
        writer.writerow(["深圳水质", "pH=7.2,COD=15mg/L,NH3-N=0.5mg/L", "water_quality"])
        writer.writerow(["广州噪声", "昼间55dB,夜间45dB", "noise"])
        writer.writerow(["成都固废", "日均处理8000吨,回收率35%", "solid_waste"])
    print(f"✅ 示例 CSV 已生成: {path}")

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("用法:")
        print("  python import_real_data.py --csv data.csv")
        print("  python import_real_data.py --json data.json")
        print("  python import_real_data.py --example")
        sys.exit(1)

    if sys.argv[1] == "--example":
        generate_example_csv()
    elif sys.argv[1] == "--csv" and len(sys.argv) > 2:
        import_from_csv(sys.argv[2])
    elif sys.argv[1] == "--json" and len(sys.argv) > 2:
        import_from_json(sys.argv[2])
    else:
        print("未知参数")

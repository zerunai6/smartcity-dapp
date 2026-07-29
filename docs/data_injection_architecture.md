# 真实数据注入层 — 架构与 Schema
# Real Data Injection Layer — Architecture & Schemas

---

## 设计原则

```
当前 (沙盒模式):  手动输入模拟数据
未来 (生产模式):  对接真实数据源 → 同样的合约 → 同样的验证逻辑
     ↑
  只需替换这一层
```

---

## 一、数据 Schema

### 1.1 碳排放数据 (Carbon Emission)

```json
{
  "schema": "carbon_emission_v1",
  "required": ["enterprise", "period", "co2_ton", "verifier"],
  "properties": {
    "enterprise": {
      "type": "string",
      "description": "企业名称 (如: 中国石化)",
      "example": "中国石油化工集团有限公司"
    },
    "uscc": {
      "type": "string",
      "description": "统一社会信用代码 (18位)",
      "example": "911100001000010421"
    },
    "period": {
      "type": "string",
      "description": "报告周期",
      "pattern": "^\\d{4}Q[1-4]$",
      "example": "2026Q3"
    },
    "co2_ton": {
      "type": "number",
      "description": "CO2排放量 (吨)",
      "minimum": 0,
      "example": 125000.5
    },
    "quota_ton": {
      "type": "number",
      "description": "碳排放配额 (吨)",
      "example": 110000
    },
    "reduction_ton": {
      "type": "number",
      "description": "减排量 (吨)",
      "example": 15000
    },
    "verifier": {
      "type": "string",
      "description": "第三方核查机构",
      "example": "中国质量认证中心 (CQC)"
    },
    "report_ipfs_cid": {
      "type": "string",
      "description": "完整审计报告 IPFS CID",
      "example": "QmXxx..."
    }
  }
}
```

### 1.2 环境监测数据 (Environmental Monitoring)

```json
{
  "schema": "env_monitoring_v1",
  "required": ["station_id", "timestamp", "pm25", "pm10"],
  "properties": {
    "station_id": {
      "type": "string",
      "description": "监测站编号 (国标)",
      "example": "110101001"
    },
    "station_name": {
      "type": "string",
      "description": "监测站名称",
      "example": "北京万寿西宫"
    },
    "city": {
      "type": "string",
      "description": "城市",
      "example": "北京市"
    },
    "timestamp": {
      "type": "string",
      "description": "ISO 8601 时间戳",
      "example": "2026-07-29T14:00:00+08:00"
    },
    "pm25": {
      "type": "number",
      "unit": "μg/m³",
      "example": 35
    },
    "pm10": {
      "type": "number",
      "unit": "μg/m³",
      "example": 60
    },
    "o3": {
      "type": "number",
      "unit": "μg/m³",
      "example": 120
    },
    "no2": {
      "type": "number",
      "unit": "μg/m³",
      "example": 40
    },
    "so2": {
      "type": "number",
      "unit": "μg/m³",
      "example": 8
    },
    "co": {
      "type": "number",
      "unit": "mg/m³",
      "example": 0.8
    },
    "aqi": {
      "type": "integer",
      "description": "空气质量指数",
      "example": 72
    },
    "source": {
      "type": "string",
      "description": "数据来源",
      "example": "中国环境监测总站 (CNEMC)"
    }
  }
}
```

### 1.3 水质监测数据 (Water Quality)

```json
{
  "schema": "water_quality_v1",
  "required": ["station_id", "timestamp", "ph"],
  "properties": {
    "station_id": {
      "type": "string",
      "example": "440305001"
    },
    "river": {
      "type": "string",
      "example": "珠江"
    },
    "timestamp": {
      "type": "string",
      "example": "2026-07-29T14:00:00+08:00"
    },
    "ph": {
      "type": "number",
      "minimum": 0,
      "maximum": 14,
      "example": 7.2
    },
    "cod": {
      "type": "number",
      "unit": "mg/L",
      "description": "化学需氧量",
      "example": 15
    },
    "nh3_n": {
      "type": "number",
      "unit": "mg/L",
      "description": "氨氮",
      "example": 0.5
    },
    "do": {
      "type": "number",
      "unit": "mg/L",
      "description": "溶解氧",
      "example": 6.8
    }
  }
}
```

---

## 二、数据注入入口

### 2.1 隐私网关注入端点

```python
# 新增端点: POST /data/inject
# 接收符合 Schema 的真实数据，自动验证格式、上链

POST /data/inject
Content-Type: application/json

{
  "schema": "carbon_emission_v1",
  "data": { ... },
  "signature": "0x..."  // 可选的数字签名
}
```

### 2.2 支持的数据源接入方式

| 接入方式 | 适用场景 | 实现 |
|---------|---------|------|
| **HTTP API** | IoT 传感器 / 第三方系统 | POST `/data/inject` |
| **CSV 批量导入** | 历史数据迁移 | `scripts/import_csv.py` (待实现) |
| **Webhook** | 实时数据推送 | `/data/inject` 支持回调 |
| **MQTT** | 物联网协议 | 需额外适配器 |
| **Modbus/OPC** | 工业协议 | 需额外适配器 |

### 2.3 批量导入脚本预留

```python
# scripts/import_real_data.py (预留)
# 从 CSV/JSON 文件批量导入真实数据

def import_carbon_data(csv_path: str):
    """
    从 CSV 导入碳排放数据
    CSV 格式: enterprise,uscc,period,co2_ton,quota_ton,verifier
    """
    pass  # TODO: 对接真实数据时实现

def import_env_data(api_endpoint: str):
    """
    从环境监测 API 实时拉取数据
    API: 中国环境监测总站开放数据接口
    """
    pass  # TODO: 对接真实 API 时实现
```

---

## 三、中国真实数据源参考

### 3.1 公开数据源

| 数据源 | 类型 | 链接 |
|--------|------|------|
| **中国碳市场** | 碳排放配额 | 上海环境能源交易所 |
| **中国环境监测总站** | PM2.5/AQI | `datacenter.mee.gov.cn` |
| **国家统计局** | 能源消耗 | `data.stats.gov.cn` |
| **各省碳交易试点** | 碳配额价格 | 北京/上海/广东/深圳/湖北/重庆 |
| **全球碳项目 (GCP)** | 全球碳排放 | `globalcarbonproject.org` |

### 3.2 真实企业案例 (公开数据)

| 企业 | 行业 | 年排放 (估算) | 碳交易参与 |
|------|------|-------------|----------|
| 中国石化 | 石油化工 | ~1.7亿吨 | ✅ 全国碳市场 |
| 宝钢股份 | 钢铁 | ~1.0亿吨 | ✅ 上海试点 |
| 华能国际 | 电力 | ~3.5亿吨 | ✅ 全国碳市场 |
| 海螺水泥 | 建材 | ~2.1亿吨 | ✅ 全国碳市场 |
| 中国铝业 | 有色 | ~0.8亿吨 | ✅ 全国碳市场 |

---

## 四、从沙盒到生产的迁移路径

```
Phase 1 (当前): 沙盒验证
  └── 模拟数据 + 本地链 + 本地 IPFS

Phase 2: 测试网部署
  └── 迁移到 Sepolia/Goerli 测试网
  └── 使用公开数据集填充

Phase 3: 真实数据接入
  └── 对接企业 API / IoT 传感器
  └── 数据格式校验 (Schema validation)
  └── 审计机构白名单管理

Phase 4: 主网上线
  └── 部署到以太坊主网 / 联盟链
  └── 真实碳信用交易
  └── 监管合规认证
```

---

## 五、合约不变性保证

**关键承诺**：从沙盒到生产，以下代码**一行不改**：

- ✅ `CarbonCreditManager.sol` — 代币逻辑
- ✅ `DataCirculationRegistry.sol` — 数据注册逻辑
- ✅ `AuditCompliance.sol` — 审计逻辑
- ✅ `gateway.py` — 隐私计算逻辑

**只需替换**：
- 数据输入源 (模拟 → 真实 API)
- RPC 地址 (localhost:8545 → 主网 RPC)
- Chain ID (1337 → 1)

---

*文档版本: 1.0 | 日期: 2026-07-29*

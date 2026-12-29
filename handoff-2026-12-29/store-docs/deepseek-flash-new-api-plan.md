# DeepSeek Flash × New API 网关方案

> **状态**：关键决策已锁定（见下）；**尚未部署**（先做前后端，再买域名/VPS）  
> **目标**：用开源 [Calcium-Ion/new-api](https://github.com/Calcium-Ion/new-api)（镜像 `calciumion/new-api`）做 **仅 DeepSeek** 的 OpenAI 兼容网关，对外 Base URL 形如 `https://api.<你的域名>/v1`  
> **经济前提**：实付 **$14**，获得面值约 **$220** 的 DeepSeek Flash 额度 → 等效折扣 **14/220 ≈ 0.06364（约 6.364%）**

官方定价来源（请以页面为准）：  
https://api-docs.deepseek.com/quick_start/pricing/

New API 倍率文档：  
https://docs.newapi.ai/en/docs/guide/console/settings/rate-settings

---

## 0. 已锁定决策（2026-11-14）

| 项 | 决定 |
|----|------|
| 用途 | **对外售卖**（非纯自用） |
| 架构 | 借 New API 做网关架构；前端售卖站 + New API 后端 |
| 基建 | **先做再买**：域名与 VPS 待产品可跑后再购 |
| 计费底 | `model_ratio=0.15`，`completion_ratio=4`，`cache_ratio=0.02`（Peak / miss 锚） |
| 主推档 | **group_ratio ≈ 0.5** → 约 **$0.15 入 / $0.60 出**（$/1M，非思考） |
| 活动档 | 约 **0.45x**，仅兑换码/开业活动，不全站锁死 |
| 不做 | 不跟到竞品 **0.3x** 打裸价格战 |
| 营销 | 开业码、邀请返佣、可用率/SLA、缓存透明、档位叙事，代替「永远最便宜」 |
| 分工 | **前端**：Kyle 另派 agent（提示词见下）；**后端**：本 Project 负责 New API |
| 缓存展示 | 定价/文档必须单独列出缓存命中输入价（`cache_ratio=0.02`） |
| 视觉路由 | Kyle **自建**更便宜的无视觉 Flash；无图→该端点，有图→满血视觉；对外可单模型名 |
| 复杂度路由 | **Roadmap · Later**（见 [roadmap.md](/cursor/stores/self/docs/roadmap.md)），非当前交付 |

前端交给外部 agent 的提示词：[frontend-agent-prompt.md](/cursor/stores/self/docs/frontend-agent-prompt.md)  
偏好索引：[preferences.md](/cursor/stores/self/preferences.md)

---

## 1. DeepSeek Flash 官方 USD 定价

**模型 ID**：`deepseek-flash`  
（遗留名 `deepseek-v4-flash` / `deepseek-v4-flash-vision-exp` 仍可接受，实际由 V4.1-Flash 承接并按 Flash 计价。）

单位：**USD / 1M tokens**

| 项目 | Off-peak | Peak |
|------|----------|------|
| 输入 · Cache Hit | **$0.003** | **$0.006** |
| 输入 · Cache Miss | **$0.15** | **$0.30** |
| 输出 | **$0.60** | **$1.20** |

**峰时定义**（UTC，周一–周五，不含中国法定节假日）：

- Peak：`01:00–04:00`、`06:00–10:00`
- 其余时间（含周末与中国节假日全天）为 Off-peak
- Off-peak = Peak 的一半

**其它**（本方案可暂不接入）：Search/Fetch $0.75/千次；OCR $0.225/千页；TTS/ASR 另表。

---

## 2. New API 配额数学

### 2.1 默认换算（仍有效）

| 常量 | 值 |
|------|-----|
| `QuotaPerUnit` | **1 USD = 500,000 quota**（默认；可在系统设置改，本方案按默认） |

用户余额、令牌额度、日志消耗均以 **quota 点数** 记账；对用户展示的「美元」≈ `quota ÷ 500000`。

### 2.2 三层倍率

按量模型公式（官方文档）：

```text
配额 = (输入 tokens + 输出 tokens × completion_ratio) × model_ratio × group_ratio
```

| 倍率 | 作用 |
|------|------|
| `model_ratio` | 相对「基准输入价」的模型系数 |
| `completion_ratio` | 输出相对输入的计费倍数（通常 = 官方输出价 / 官方输入价） |
| `group_ratio` | 用户分组折扣/加价（默认 `1.0`） |

**基准心智**（与文档示例一致）：

- `model_ratio = 1` ≈ **$2 / 1M 输入 tokens**
- 因此：`model_ratio = 官方输入价($/M) ÷ 2`
- `completion_ratio = 官方输出价 ÷ 官方输入价（cache miss）`
- 面板「美元价」≈ `配额 / 500000`

推导校验（gpt-4o 官方 $2.5 in / $10 out → ratio `1.25` / `4`）：  
1M 输入 → 配额 `1e6 × 1.25 = 1.25e6` → `$2.5` ✓

### 2.3 Prompt vs Completion 扣费

- **输入（prompt）tokens**：按 `1 × model_ratio × group_ratio` 计入  
- **输出（completion）tokens**：按 `completion_ratio × model_ratio × group_ratio` 计入  
- 流程：先按预估 **预扣**，请求结束后按实际 usage **多退少补**

### 2.4 Cache 倍率（New API 支持）

DeepSeek 渠道支持 **Prompt Cache Ratio / `cache_ratio`**（命中缓存的输入按更低系数计费）。

语义（相对 **cache miss 输入价**）：

```text
cache_ratio ≈ 官方 cache hit 价 / 官方 cache miss 价
```

对 Flash（peak 或 off-peak 比例相同）：

```text
0.006 / 0.30 = 0.003 / 0.15 = 0.02
```

> 注意：历史默认里 `deepseek-chat` 等曾用 `0.25`，那是旧模型价比；**Flash 必须设 `0.02`**，否则缓存命中会被多收约 12.5 倍。

### 2.5 上游美元成本 ↔ 面板倍率 ↔ 对外标价

```text
上游实付 ≈ 官方价 × (14/220)          # Kyle 的进货折扣
面板对用户扣费(USD) ≈ 配额/500000
若 model_ratio 按「官方价」配置 → 对外≈官方标价（模式 B）
若再 × (14/220) → 对外≈Kyle 真实成本（模式 A）
```

**New API 本身不做 peak/off-peak 自动切价**（除非另配表达式计费）。实践上先选一个 **锚定价带**（建议对外卖：用 Peak；自用成本核算：可按多数流量时段选 Peak 或 Off-peak）。

---

## 3. 14 → 220 的等效倍率与推荐配置

### 3.1 折扣

| 项 | 值 |
|----|-----|
| 实付 | $14 |
| 面值额度 | $220 |
| 等效乘数 | **14/220 ≈ 0.063636** |
| 相对官方 | 约 **6.36 折进货**（或理解为面值的 6.36% 成本） |

### 3.2 锚定「官方标价」倍率（Peak · Cache Miss）

以 Peak / Miss 为对外标价锚（更保守、不易亏峰时）：

| 项 | 计算 | 推荐值 |
|----|------|--------|
| `model_ratio` | `0.30 / 2` | **0.15** |
| `completion_ratio` | `1.20 / 0.30` | **4** |
| `cache_ratio` | `0.006 / 0.30` | **0.02** |
| `group_ratio` | 标准用户 | **1.0** |

若锚定 Off-peak：`model_ratio = 0.075`，`completion_ratio` 仍为 **4**，`cache_ratio` 仍为 **0.02**。

### 3.3 两种定价模式

#### 模式 A — 成本镜像 / 成本回收（对用户接近 Kyle 真实成本）

在官方锚定价上再乘进货折扣：

| 设置 | Peak 锚 | Off-peak 锚 |
|------|---------|-------------|
| `model_ratio` | `0.15 × 14/220 ≈` **0.009545** | `0.075 × 14/220 ≈` **0.004773** |
| `completion_ratio` | **4** | **4** |
| `cache_ratio` | **0.02** | **0.02** |

- 适合：自用、内部团队、不愿对外「加价」  
- 面板显示的「$」≈ 你的真实上游成本（在所选价带内）  
- **不适合**直接对外按面值卖额度（用户会按极低价耗尽你的 $220 面值）

#### 模式 B — 按官方标价（或再加毛利）对外卖

| 设置 | Peak 锚（推荐对外） | 说明 |
|------|---------------------|------|
| `model_ratio` | **0.15** | 对齐官方 Peak Miss 输入 |
| `completion_ratio` | **4** | 对齐官方出/入比 |
| `cache_ratio` | **0.02** | 对齐官方 hit/miss |
| 毛利（可选） | `group_ratio = 1.1~1.3` 或 `model_ratio × (1+m)` | 例如 20% 毛利：`group_ratio=1.2` |

- Kyle 上游仍按 ~6.36% 成本消耗 $220 面值  
- 用户按官方（或略高）付费 → **毛利 ≈ 面值 − 实付 − 运营成本**  
- 卖「$220 面值」时：用户侧充值 quota = `220 × 500000 = 110,000,000`；你实付对应成本约 $14

**已采纳（对外售卖）**：模式 B + Peak 锚 + 分组售卖  

- 底：`model_ratio=0.15`，`completion_ratio=4`，`cache_ratio=0.02`  
- 主推分组：`group_ratio=0.5`（≈ $0.15 / $0.60）  
- 活动分组：约 `0.45`（兑换码）  
- 自用成本镜像（模式 A）仅作内部核算参考，不对默认用户开放  

### 3.4 算例：N 输入 + M 输出

取 **N = 100,000** 输入（全 miss）、**M = 10,000** 输出；上游按 **Peak**；`group_ratio=1`。

#### 上游官方账单

| 部分 | 计算 | USD |
|------|------|-----|
| 输入 miss | `0.1M × $0.30` | $0.030 |
| 输出 | `0.01M × $1.20` | $0.012 |
| **合计官方** | | **$0.042** |
| **Kyle 真实成本** | `$0.042 × 14/220` | **≈ $0.002673** |

#### New API 扣费

有效 token 权：`100000 + 10000 × 4 = 140000`

| 模式 | model_ratio | 配额 | 面板 USD |
|------|-------------|------|----------|
| A 成本镜像 | 0.009545 | `140000 × 0.009545 ≈ 1336.3` | **≈ $0.002673** |
| B 官方标价 | 0.15 | `140000 × 0.15 = 21000` | **$0.042** |
| B+20% 毛利 | 0.15，`group_ratio=1.2` | `21000 × 1.2 = 25200` | **$0.0504** |

若同请求输入 **全部 cache hit**（官方 Peak）：

| | 上游官方 | Kyle 成本 | 模式 B（cache_ratio=0.02）约 |
|--|----------|-----------|------------------------------|
| 输入 | `0.1M × $0.006 = $0.0006` | ×14/220 | 输入按 miss 价的 2% 计 |
| 输出 | `$0.012` | ×14/220 | 同 completion |
| 合计 | **$0.0126** | **≈ $0.000802** | 配额 ≈ `(100000×0.02 + 10000×4)×0.15 = 7500` → **$0.015** |

> Cache 路径依赖渠道正确回传 `prompt_cache_hit_tokens` 等字段；部署后需用真实请求对一下日志与 DeepSeek 账单。

---

## 4. 零到一部署路线（讨论，不执行）

### 4.1 Docker Compose

上游仓库提供 `docker-compose.yml`（镜像 `calciumion/new-api:latest`，默认端口 **3000**，依赖 Postgres + Redis）。要点：

1. `git clone` / 下载 compose  
2. **改掉**默认 DB/Redis 密码、`SESSION_SECRET`  
3. `docker compose up -d` → 本机 `http://localhost:3000`  
4. 首次登录改 **管理员密码**

### 4.2 只加 DeepSeek 渠道

| 项 | 建议 |
|----|------|
| 渠道类型 | DeepSeek / OpenAI 兼容 |
| Base URL | `https://api.deepseek.com`（或文档要求的上游地址） |
| API Key | Kyle 的 DeepSeek Key（**仅存服务端**） |
| 模型 | 仅 `deepseek-flash` |
| 倍率 | 按第 3 节模式 A 或 B 写入系统「计费倍率」 |
| Cache | 渠道/运营设置里 `Prompt Cache Ratio = 0.02` |

不要接其它供应商，避免串额度与倍率混乱。

### 4.3 冒烟测试（OpenAI 兼容）

```bash
curl https://api.<domain>/v1/chat/completions \
  -H "Authorization: Bearer sk-NEWAPI签发的令牌" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek-flash",
    "messages": [{"role":"user","content":"ping"}]
  }'
```

本地未绑域名时把 URL 换成 `http://localhost:3000/v1/...`。核对：HTTP 200、usage 有 input/output、New API 日志配额与第 3.4 公式一致。

### 4.4 自定义域名 + HTTPS → `https://api.<domain>/v1`

任选其一（讨论级）：

| 方案 | 做法 |
|------|------|
| Cloudflare | DNS A/AAAA → VPS；橙云代理 + SSL；回源 3000 或反代端口 |
| Caddy | `api.example.com { reverse_proxy localhost:3000 }` 自动 HTTPS |
| Nginx | `server_name api.example.com;` + certbot；`proxy_pass http://127.0.0.1:3000` |

客户端 Base URL 填：`https://api.<domain>/v1`（多数 SDK 会自己拼 `/chat/completions`）。

### 4.5 安全清单

- 强管理员密码；关闭或限制注册（自用可开 Self-use）  
- **上游 DeepSeek Key** 与 **对外 New API Token** 隔离；对外只发后者  
- 令牌设额度上限、过期时间、模型白名单（仅 flash）  
- 系统/模型级 **速率限制**；必要时 Cloudflare WAF / IP 限制  
- Compose 密码、`SESSION_SECRET`、防火墙只开 80/443  
- 定期导出用量日志，与 DeepSeek 控制台对账  

---

## 5. Kyle 构建前必须拍板的问题

| # | 决策 | 影响 |
|---|------|------|
| 1 | **VPS / 域名**：是否已有？区域与预算？ | 决定 Cloudflare vs Caddy、延迟、合规 |
| 2 | **售价策略**：模式 A 成本 / 模式 B 官方 / 自定义毛利？ | 直接决定 `model_ratio` 与 `group_ratio` |
| 3 | **单用户自用 vs 多租户售卖？** | 注册开关、令牌体系、支付与风控复杂度 |
| 4 | **价带锚**：Peak / Off-peak / 混合？ | New API 无官方自动峰谷时，错锚会导致亏或虚高 |
| 5 | **$220 面值是否按 DeepSeek 官方美元余额定义？** | 若面值算法不同，14/220 需重算 |
| 6 | 是否对外暴露 Search/Fetch/OCR/语音？ | 需另配按次价，本方案默认只做 chat |

---

## 6. 建议落地参数（一页纸）

**假设**：对外卖、对齐官方 Peak、无额外毛利、仅 `deepseek-flash`。

```json
{
  "model": "deepseek-flash",
  "model_ratio": 0.15,
  "completion_ratio": 4,
  "cache_ratio": 0.02,
  "group_ratio": 1.0,
  "quota_per_usd": 500000,
  "note": "面板美元 ≈ 官方 Peak；Kyle 进货成本 ≈ 面板美元 × 14/220"
}
```

**自用成本镜像**则仅改：`"model_ratio": 0.009545`（`0.15 * 14/220`）。

---

## 参考链接

- DeepSeek 定价：https://api-docs.deepseek.com/quick_start/pricing/  
- New API 仓库：https://github.com/Calcium-Ion/new-api  
- New API 倍率设置：https://docs.newapi.ai/en/docs/guide/console/settings/rate-settings  
- Compose 示例：https://raw.githubusercontent.com/QuantumNous/new-api/main/docker-compose.yml  

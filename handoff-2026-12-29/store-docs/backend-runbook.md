# New API 后端运行手册（DeepSeek Flash relay）

> **状态**：可操作手册；**尚未购买域名/VPS**。先在本机或任意现有机器用 Docker 冒烟，再拷到 VPS。  
> **镜像**：`calciumion/new-api:latest`（上游 [QuantumNous/new-api](https://github.com/QuantumNous/new-api) / Calcium-Ion）  
> **对外 Base URL（日后）**：`https://api.<domain>/v1`  
> **公开模型名**：`deepseek-flash`（单一名称；有图/无图分流见 §6；路线图见 [`roadmap.md`](./roadmap.md)）

配套：

- 计费与锁定决策：[`deepseek-flash-new-api-plan.md`](./deepseek-flash-new-api-plan.md)
- 路线图：[`roadmap.md`](./roadmap.md)
- 前端可依赖的合同：[`backend-api-contract.md`](./backend-api-contract.md)
- 可拷贝 Compose：[`../internal/new-api/`](../internal/new-api/)

---

## 1. 快速启动（Docker Compose）

### 1.1 Bootstrap：SQLite（零依赖，适合本机冒烟）

项目内已备好：

```bash
cd /path/to/copy/of/internal/new-api   # 拷到目标机后
cp .env.example .env
# 编辑 .env：至少改 SESSION_SECRET
docker compose -f docker-compose.yml up -d
```

- 控制台：`http://localhost:3000`
- **未设置 `SQL_DSN` → SQLite**（数据在挂载的 `./data`）
- Bootstrap **可不挂 Redis**；生产不要长期用 SQLite

健康检查：

```bash
curl -s http://localhost:3000/api/status
# 期望含 "success": true
```

### 1.2 生产目标：Postgres + Redis

官方推荐见：

- https://docs.newapi.ai/en/docs/installation/deployment-methods/docker-compose-installation
- https://raw.githubusercontent.com/QuantumNous/new-api/main/docker-compose.yml

要点：

| 组件 | Bootstrap | Production |
|------|-----------|------------|
| DB | SQLite（`SQL_DSN` 留空） | **PostgreSQL ≥ 9.6**（`SQL_DSN=postgresql://...`） |
| Cache | 可选 | **Redis**（`REDIS_CONN_STRING=redis://:...`） |
| `SESSION_SECRET` | 必填（持久随机串） | 必填；多节点必须相同 |
| 端口 | `3000` | 仅本机；对外用 Caddy/Nginx 反代 80/443 |

**切勿**把示例密码 `123456` / `random_string` 带进生产。`SESSION_SECRET` 设成字面量 `random_string` 时进程会拒绝启动。

生成密钥：

```bash
openssl rand -hex 32
```

---

## 2. 环境变量（Env）

完整列表：https://docs.newapi.ai/en/docs/installation/config-maintenance/environment-variables

| 变量 | Bootstrap | 说明 |
|------|-----------|------|
| `TZ` | `Asia/Taipei` | 日志与本地时间；峰谷计费仍以 DeepSeek UTC 规则为准 |
| `SESSION_SECRET` | **必改** | Session / 多节点共享密钥 |
| `CRYPTO_SECRET` | 可与上同 | 共享 Redis 的节点须一致；默认回落到 `SESSION_SECRET` |
| `SQL_DSN` | 留空=SQLite | Prod：`postgresql://USER:PASS@postgres:5432/new-api` |
| `REDIS_CONN_STRING` | 可选 | Prod：`redis://:PASS@redis:6379` |
| `BATCH_UPDATE_ENABLED` | `true` | 官方 Compose 默认开 |
| `ERROR_LOG_ENABLED` | `true` | 便于排障 |
| `GENERATE_DEFAULT_TOKEN` | 可选 `true` | 新用户自动发一把 token |
| `SESSION_COOKIE_SECURE` | 本地勿开 | **HTTPS 控制台上线后**设 `true` |
| `SESSION_COOKIE_TRUSTED_URL` | — | Secure=true 时必填：精确 HTTPS Origin，逗号分隔，无通配 |
| `TRUSTED_PROXIES` | 反代后设置 | Caddy/Nginx 所在网段；`none`=严格不信任代理 |
| `FRONTEND_BASE_URL` | 可选 | 营销站域名，slave / 未匹配路由重定向用 |
| `STREAMING_TIMEOUT` | 默认即可 | 空补全时可加大（秒） |

**HTTPS later（不要现在买基建）**：上线 `https://api.<domain>` 后，为控制台 Origin 打开 Secure Cookie，并配置反代可信网段。OpenAI 兼容 `/v1` 用 Bearer token，不依赖这些 Cookie。

---

## 3. Admin bootstrap（管理员初始化）

现代版本（官方 Docker Compose 文档）：

1. 打开 `http://<host>:3000` → **初始化页**（首次安装）
2. 自设管理员 `username`（≤12 字符）与 `password`（≥8 字符）
3. 运营模式：对外售卖请 **关闭 Self-use / 按产品需要开注册**；不要用「纯自用」档当公网售卖站
4. 登录后立刻确认：强密码、仅你持有 Root

> 旧文档里的默认 `root` / `123456` **已过时**；以初始化向导为准。

初始化后建议（控制台）：

- 系统设置 → 开启/限制注册（售卖站通常开注册 + 邮件/人机验证后续再加）
- 关闭无关模型；只暴露 `deepseek-flash`（及内部别名，见 §6）
- 配置倍率与分组（§4–5）

---

## 4. DeepSeek 官方渠道（vision / 满血 Flash）

| 项 | 值 |
|----|-----|
| 渠道类型 | **DeepSeek**（内置）或 OpenAI 兼容 |
| Base URL | `https://api.deepseek.com`（不要带 `/v1` 路径尾巴，除非该类型 UI 另有说明） |
| API Key | `sk-DEEPSEEK_OFFICIAL_PLACEHOLDER`（**仅存渠道密钥，勿提交 Git**） |
| 公开模型列表 | 见 §6（至少包含对外名与内部视觉别名之一） |
| 上游真实模型 | `deepseek-flash` |

渠道页参考：https://docs.newapi.ai/zh/docs/guide/feature-guide/admin/channel

### 4.1 锁定倍率（Model / Completion / Cache）

在 **系统设置 → 倍率 / Ratio Settings**（及 Cache 相关配置）写入：

| 键 | 锁定值 | 含义 |
|----|--------|------|
| `model_ratio` | **0.15** | Peak cache-miss 输入锚（`$0.30/1M ÷ $2`） |
| `completion_ratio` | **4** | 输出 / miss 输入 |
| `cache_ratio` | **0.02** | hit / miss（Flash **必须** 0.02，勿用旧 deepseek-chat 的 0.25） |

JSON 示意（按控制台实际字段合并进模型倍率表）：

```json
{
  "deepseek-flash": 0.15,
  "deepseek-flash-text": 0.15,
  "deepseek-flash-vision": 0.15
}
```

```json
{
  "deepseek-flash": 4,
  "deepseek-flash-text": 4,
  "deepseek-flash-vision": 4
}
```

```json
{
  "deepseek-flash": 0.02,
  "deepseek-flash-text": 0.02,
  "deepseek-flash-vision": 0.02
}
```

内部别名与公开名用**同一套售价倍率**，避免路由切换导致账单跳变。成本差来自上游（自建文本更便宜），不是面板倍率。

文档：https://docs.newapi.ai/en/docs/guide/console/settings/rate-settings

Cache 支持渠道含 DeepSeek；也可在渠道级设 Prompt Cache Ratio（0–1）。**模型级 `cache_ratio=0.02` 以系统倍率为准并核对渠道未覆盖成错误值。**

---

## 5. 用户分组（Groups）

| Group | `group_ratio` | 对外约价（$/1M，非思考，Peak 锚 × ratio） | 用途 |
|-------|---------------|------------------------------------------|------|
| `standard` / `default` | **0.25** | 输入 **$0.075** / 输出 **$0.30**；cache hit 输入 ≈ **$0.0015**（=0.5×官方離峰） | 默认售卖档 |
| `promo` | **≈0.225** | ≈ $0.0675 / $0.27；hit ≈ $0.00135 | 仅兑换码 / 开业活动 |

> **改价流程（API-94）：** 不要手改 `brand.js` + 全站 rebuild。写 live SSOT `/opt/cachedeep/config/pricing.json`（Admin PUT `/api/pricing` 或 `node scripts/apply-pricing.mjs --sync`），sidecar 同步 New API `GroupRatio`。详见 [`pricing-change-architecture.md`](./pricing-change-architecture.md)。

```json
{
  "default": 0.25,
  "standard": 0.25,
  "promo": 0.225
}
```

操作要点：

1. 系统「分组倍率」写入上表  
2. 新用户默认分到 `standard`  
3. `promo`：**兑换码（redemption）** 发放时把用户/令牌切到该组（后续做；先建好组）  
4. 渠道的「分组」字段勾选 `standard`（及需要时的 `promo`），否则该组用户选不中渠道  
5. **禁止**用改 `model_ratio` 做促销；促销只动 `group_ratio` / 分组归属

---

## 6. 双上游路由（有图 / 无图）— Roadmap **Next**

对齐 [`roadmap.md`](./roadmap.md)：有图/无图硬路由属 **Next**（有域名/VPS 与自建端点后）。公开模型名始终 **`deepseek-flash`**；前端与用户不选「文本版 / 视觉版」。

### 6.1 产品目标（Next）

| 请求特征 | 内部模型别名 | 上游 |
|----------|--------------|------|
| 含图片（`image_url` 等） | `deepseek-flash-vision` | DeepSeek **官方满血视觉** Flash |
| 纯文本（无图） | `deepseek-flash-text` | Kyle **自建更便宜、无视觉** Flash |

两别名使用**同一套对外倍率**（§4），避免路由切换导致账单跳变。成本差来自上游，不是面板倍率。

**Now（进行中）**：可先只配官方渠道、公开名 `deepseek-flash`，跑通倍率/分组/冒烟；不阻塞文档与前端契约。

### 6.2 诚实结论（New API 原生能力）

**New API 不能按「请求里是否有图」在同一公开模型名下自动选渠道。**

渠道选择维度是：`(用户/令牌 group, model 名, 优先级, 权重, 健康状态)`。  
同名 `deepseek-flash` 挂两个渠道时，只会按优先级/权重负载或故障转移，**不会**读 `messages[].content[].type == image_url`。

社区曾有按内容选模型的 PR（[#4093](https://github.com/QuantumNous/new-api/pull/4093)，关联 [#4066](https://github.com/QuantumNous/new-api/issues/4066)）：`model=auto` + 检测图片/tools。该 PR **已关闭且未合并**（`merged: false`）。Issue 里的「双渠道 + 重试撞 400」workaround **不适合**对外单一模型名售卖。

模型映射（`{"client":"upstream"}`）只做**名称改写**，不做内容分支。

### 6.3 推荐方案（最小自定义 relay / sidecar）

在 New API **前面**放一层极薄的 OpenAI 兼容 sidecar（Caddy 也可先反代到该 sidecar）：

```text
Client  --Authorization: Bearer sk-NEWAPI-->  Vision Router (sidecar)
                                              |  检测 messages 是否含 image_url / image
                                              |  无图: model := deepseek-flash-text
                                              |  有图: model := deepseek-flash-vision
                                              v
                                         New API :3000
                                              |  两渠道分别只挂一个内部模型名
                                              +--> Channel TEXT  → Kyle self-deploy (OpenAI-compatible)
                                              +--> Channel VISION → https://api.deepseek.com
```

**New API 内配置：**

| 渠道 | Base URL | Key | 模型列表（用户侧） | 模型映射 | 分组 |
|------|----------|-----|-------------------|----------|------|
| `flash-text` | `https://SELF_DEPLOY_FLASH_BASE_PLACEHOLDER` | `sk-SELF_DEPLOY_PLACEHOLDER` | `deepseek-flash-text` | 可选：`{"deepseek-flash-text":"<upstream-id>"}` | standard, promo |
| `flash-vision` | `https://api.deepseek.com` | `sk-DEEPSEEK_OFFICIAL_PLACEHOLDER` | `deepseek-flash-vision` | 可选：`{"deepseek-flash-vision":"deepseek-flash"}` | standard, promo |

Sidecar 行为：

1. 透传 `Authorization` / body（除改写 `model`）  
2. 检测规则（最小）：任意 message 的 content 数组含 `type: "image_url"`（以及日后 `input_image` 若启用）→ vision  
3. 上游响应里的 `"model"` 字段**写回** `deepseek-flash`，避免客户端看见内部名  
4. 令牌额度、倍率、日志仍全部由 New API 记账（内部两别名倍率相同）

```text
has_image = any content part type in {"image_url", "input_image"}
upstream_model = "deepseek-flash-vision" if has_image else "deepseek-flash-text"
forward body.model = upstream_model
on response: body.model = "deepseek-flash"
```

**阻塞依赖（Next）**：Kyle 自建文本 Flash 的 Base URL + Key；域名/VPS。占位即可先只跑官方渠道冒烟。

### 6.4 备选路径

| 方案 | 评价 |
|------|------|
| **A. Sidecar（上节）** | **推荐**：不 fork、对外单模型名、实现量小 |
| **B. 向上游贡献/自维 PR** | 在 relay 对指定模型做内容感知再选 channel；维护成本高 |
| **C. 对外暴露两个模型名** | 产品已否决；前端也不应让用户选 |
| **D. 仅官方单渠道** | Now 冒烟最快；无文本成本优化 |

### 6.5 系统提示（能力话术）

视觉能力问题由**产品 system prompt**（渠道「系统提示词」或应用层）回答：支持看图；请用户上传图片。路由层只负责有图走满血、无图走自建。

### 6.6 Later（仅指针，本手册不展开实现）

**复杂度路由**（无图再判简单→便宜端 / 复杂→满血；启发式或小分类器；**不覆盖**有图→视觉硬规则）列在路线图 **Later**，见 [`roadmap.md`](./roadmap.md)。**不是**近期交付项；本 runbook 不写 flag、启发式阈值或分类器规格。

---

## 7. Curl 冒烟（`/v1/chat/completions`）

先在控制台为测试用户创建 **API Token**（`sk-...`），模型白名单含 `deepseek-flash`（Now 单渠道）或内部别名（Next 有 sidecar 时客户端仍只发 `deepseek-flash`）。

### 7.1 本地（无域名）

```bash
export NEWAPI_BASE="http://localhost:3000/v1"
export NEWAPI_KEY="sk-NEWAPI_TOKEN_PLACEHOLDER"

curl -sS "$NEWAPI_BASE/chat/completions" \
  -H "Authorization: Bearer $NEWAPI_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek-flash",
    "messages": [{"role":"user","content":"ping"}],
    "max_tokens": 32
  }'
```

期望：HTTP 200；`choices[0].message.content` 非空；`usage` 含 prompt/completion；控制台日志有扣费。

### 7.2 日后公网

```bash
export NEWAPI_BASE="https://api.<domain>/v1"
# 同上 curl
```

### 7.3 视觉（Next sidecar / 官方渠道）

```bash
curl -sS "$NEWAPI_BASE/chat/completions" \
  -H "Authorization: Bearer $NEWAPI_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek-flash",
    "messages": [{
      "role": "user",
      "content": [
        {"type": "text", "text": "描述这张图"},
        {"type": "image_url", "image_url": {"url": "https://example.com/sample.png"}}
      ]
    }],
    "max_tokens": 64
  }'
```

有 sidecar 时应打到 vision 渠道；核对 New API 日志里的内部模型名为 `deepseek-flash-vision`。

### 7.4 配额心算（standard，`group_ratio=0.5`）

默认 `1 USD = 500000 quota`。

100k miss 输入 + 10k 输出：

```text
effective = 100000 + 10000×4 = 140000
quota = 140000 × 0.15 × 0.5 = 10500
USD ≈ 10500 / 500000 = $0.021
```

（相对官方 Peak 面板价减半，符合 0.5x 档。）

---

## 8. 域名 / HTTPS 清单（Caddy，稍后执行）

**现在不要购买域名或 VPS。** 产品可跑后再做：

1. 购 VPS + 域名；DNS：`api.<domain>` A/AAAA → VPS  
2. 防火墙仅开 22/80/443；New API 只听 `127.0.0.1:3000` 或 Docker 内网  
3. 安装 Caddy，示例 Caddyfile：

```caddyfile
api.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

4. 若 sidecar 存在：Caddy → sidecar → New API  
5. 设置 `SESSION_COOKIE_SECURE=true` 与 `SESSION_COOKIE_TRUSTED_URL`（控制台 Origin）  
6. `TRUSTED_PROXIES` 设为 Caddy 出口网段  
7. 客户端 Base URL：`https://api.<domain>/v1`  
8. 证书自动由 Caddy 申请；验证 `curl https://api.<domain>/v1/models -H "Authorization: Bearer sk-..."`

Cloudflare 橙云亦可，注意回源与 WebSocket/SSE（流式）超时。

---

## 9. Secrets 纪律

| 可以 | 不可以 |
|------|--------|
| 占位符：`sk-DEEPSEEK_OFFICIAL_PLACEHOLDER`、`CHANGE_ME_SESSION_SECRET` | 把真实 DeepSeek / 自建 / New API 密钥写进 Git 或本仓库 docs |
| `.env` 仅在服务器本地；`.env.example` 无真值 | 把 `.env` 提交到版本库 |
| 截图打码 Key | 在工单/聊天贴完整 Key |

上游 DeepSeek Key **只**在 New API 渠道里；对外只发 New API 签发的 `sk-` token。

---

## 10. 上线检查清单（短）

- [ ] Compose 起来；`/api/status` OK  
- [ ] Admin 初始化完成；默认弱口令不存在  
- [ ] `model_ratio=0.15` / `completion_ratio=4` / `cache_ratio=0.02`  
- [ ] Groups：`standard=0.5`，`promo≈0.45`  
- [ ] 官方渠道 Base `https://api.deepseek.com`，模型 `deepseek-flash`（或 vision 别名）  
- [ ] Curl 文本 200 + 配额与公式大致一致  
- [ ] （Next）Sidecar 无图→text 渠道、有图→vision 渠道；响应 model 仍为 `deepseek-flash`  
- [ ] 密钥未入库；生产 Postgres+Redis+HTTPS 计划已读（见 roadmap Later）  

---

## 参考

- New API 仓库：https://github.com/QuantumNous/new-api  
- 镜像：`calciumion/new-api`  
- 倍率：https://docs.newapi.ai/en/docs/guide/console/settings/rate-settings  
- 环境变量：https://docs.newapi.ai/en/docs/installation/config-maintenance/environment-variables  
- 渠道：https://docs.newapi.ai/zh/docs/guide/feature-guide/admin/channel  
- DeepSeek 定价：https://api-docs.deepseek.com/quick_start/pricing/  
- 内容路由未合并 PR：https://github.com/QuantumNous/new-api/pull/4093  

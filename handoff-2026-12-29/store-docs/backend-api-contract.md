# Backend API Contract（前端可依赖）

> New API 网关契约摘要。字段冲突时以运行中的 New API / 其 OpenAPI 为准。  
> 完整运维见 [`backend-runbook.md`](./backend-runbook.md)；路线图见 [`roadmap.md`](./roadmap.md)。

---

## 1. Base URL

| 环境 | Shape |
|------|--------|
| 本地冒烟 | `http://localhost:3000/v1` |
| 生产（日后） | `https://api.<domain>/v1` |

前端用环境变量（如 `NEXT_PUBLIC_API_BASE`）配置**含 `/v1` 的根**；SDK 再拼 `/chat/completions` 等。  
管理/控制台 REST（登录、令牌 CRUD）通常打在**同源根**（无 `/v1`），例如 `https://api.<domain>/api/...`。营销站与 API 子域分离时，用 CORS / BFF；本契约假设控制台可调用 New API 的 `/api/*`。

**公开模型名（唯一）：** `deepseek-flash`  
有图/无图分流由后端（Next：sidecar）完成；前端**不要**暴露 `deepseek-flash-text` / `deepseek-flash-vision`。

---

## 2. Auth

### 2.1 用户会话（控制台）

| 步骤 | Method / Path | 说明 |
|------|---------------|------|
| 注册 | `POST /api/user/register` | body: `username`, `password`, … |
| 登录 | `POST /api/user/login` | 返回用户信息；后续请求需用户鉴权 |
| 当前用户 | `GET /api/user/self` | 余额等 |
| 登出 | `POST /api/user/logout` | |

鉴权头（管理 API，按 New API 现行约定）：

```http
Authorization: Bearer <user_access_token>
New-Api-User: <user_id>
```

登录后可用 `GET /api/user/token` 生成/轮换用户级 access token（用于调用 `/api/*`，**不是**给最终用户调 LLM 的 sk- 令牌）。

### 2.2 LLM 调用（OpenAI 兼容）

```http
Authorization: Bearer sk-<newapi_api_token>
```

- 仅使用 New API **令牌管理**签发的 `sk-...`  
- **不要**把上游 DeepSeek Key 发给前端或终端用户  

---

## 3. Tokens（API Key CRUD）

前缀：`/api/token/`（需 §2.1 用户鉴权）

| 操作 | Method / Path |
|------|---------------|
| 列表 | `GET /api/token/?p=1&size=20` |
| 创建 | `POST /api/token/` |
| 更新 | `PUT /api/token/` |
| 仅改状态 | `PUT /api/token/?status_only=true` |
| 删除 | `DELETE /api/token/:id` |

创建/更新常用字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `name` | string | ≤30 字符 |
| `key` | string | 创建后返回的 `sk-...`（展示一次/列表掩码按版本） |
| `status` | number | 启用/禁用 |
| `remain_quota` | number | 剩余配额点数 |
| `unlimited_quota` | boolean | 是否不限额度 |
| `expired_time` | number | Unix 秒；`-1` = 永不过期 |
| `model_limits_enabled` | boolean | 是否限制模型 |
| `model_limits` | string/array | 建议仅 `deepseek-flash` |
| `group` | string | 如 `standard` / `promo` |
| `allow_ips` | string | 可选 IP 白名单 |

---

## 4. Billing display fields

### 4.1 单位

| 常量 | 值 |
|------|-----|
| `QuotaPerUnit` | **500000** quota = **1 USD**（默认，勿在前端写死其它值除非后端改过） |

展示：

```text
usd ≈ quota / 500000
```

### 4.2 用户余额（`GET /api/user/self`）

| 字段 | 含义 | 前端展示建议 |
|------|------|--------------|
| `quota` | 当前剩余配额点数 | 余额 USD = `quota / 500000` |
| `used_quota` | 累计已用点数 | 已用 USD |
| `group` | 用户分组 | `standard` / `promo` 等 |

可用分组与倍率：`GET /api/user/self/groups`（含 `ratio` 等）。

### 4.3 对外标价（营销/文档；非 API 字段）

锁定售价（非思考，Peak 锚 × group）：

| 档位 | group | group_ratio | 输入 miss | 输入 cache hit | 输出 |
|------|-------|-------------|-----------|----------------|------|
| 标准 | `standard` / `default` | **0.25** | **$0.075**/1M | **$0.0015**/1M | **$0.30**/1M |
| 活动 | `promo` | **≈0.225** | ≈$0.0675 | ≈$0.00135 | ≈$0.27 |

底倍率（后端配置，前端只展示结果价）：

- `model_ratio = 0.15`
- `completion_ratio = 4`
- `cache_ratio = 0.02`

**缓存命中必须单独一行展示**（不要只写一个「输入价」）。

### 4.4 Chat usage（LLM 响应）

`POST /v1/chat/completions` 响应中的 `usage`（OpenAI 形）：

| 字段 | 说明 |
|------|------|
| `prompt_tokens` | 输入 |
| `completion_tokens` | 输出 |
| `total_tokens` | 合计 |
| `prompt_tokens_details.cached_tokens` 等 | 若上游回传；用于核对 cache 计费（以 New API 日志为准） |

扣费发生在 New API；前端消费明细以控制台日志 / 用量 API 为准（若启用）。

---

## 5. Chat Completions（最小）

```http
POST {API_BASE}/chat/completions
Authorization: Bearer sk-...
Content-Type: application/json
```

```json
{
  "model": "deepseek-flash",
  "messages": [{"role": "user", "content": "ping"}],
  "stream": false
}
```

多模态（文档示例即可；路由由后端 Next 处理）：

```json
{
  "model": "deepseek-flash",
  "messages": [{
    "role": "user",
    "content": [
      {"type": "text", "text": "描述这张图"},
      {"type": "image_url", "image_url": {"url": "https://example.com/a.png"}}
    ]
  }]
}
```

响应中的 `model` 对外视为 `deepseek-flash`（sidecar 会写回）。

---

## 6. 前端不要做的事

- 自己实现计费引擎或改倍率  
- 向用户展示或要求选择内部模型别名  
- 把复杂度路由当成近期功能（属 roadmap **Later**）  
- 提交或硬编码真实 API Key  

---

## 7. 参考

- Runbook：[`backend-runbook.md`](./backend-runbook.md)  
- Roadmap：[`roadmap.md`](./roadmap.md)  
- New API 用户 API 示例：https://doc.newapi.pro/en/api/fei-user/  
- Token API：https://doc.newapi.pro/en/api/fei-token-management/  
- 倍率：https://docs.newapi.ai/en/docs/guide/console/settings/rate-settings  

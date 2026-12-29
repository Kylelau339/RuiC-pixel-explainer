# Roadmap — CacheDeep（DeepSeek Flash 中转）

## Now（已上 VPS · 收口中）

- **生产站：** `https://cachedeep.com` + `https://api.cachedeep.com/v1`（Cloudflare DNS · 野草云 HK · Caddy）
- 前端：营销站 + 控制台 + Admin（静态 export 于 `/opt/cachedeep/frontend`）
- 真实 Auth：New API 注册/验证/登录；Resend `noreply@cachedeep.com`；Turnstile
- 计费底已写入 New API：`model_ratio=0.15` / `completion_ratio=4` / launch promo `CacheRatio[flash]=0`；`group_ratio.default=0.5` → **$0.15 / $0.60**；公开模型仅 **`deepseek-v4.1-flash`**
- OPCPay Deep 充值 sidecar；settle → New API wallet；邀请命中換存卡 entitlement + post-credit
- **Routing MVP：** `internal/routing-proxy/` 挂在 `api…/v1*` — text_simple→eco，vision/full→flash；`/v1/models` 隐藏 eco（上游仍共用一个 channel，拆池待办）

## Next

1. Kyle 真机 Alipay 走通一笔 OPCPay `transactionQuery=PAID`（模拟 settle 已绿）
2. 拆 eco / vision **独立上游 URL + key**（Vault / 双 channel）；sticky Redis
3. Postgres + Redis 替换 SQLite；R2 日备
4. Console：兑换码 / inbox / Stripe Checkout 去 mock
5. Admin 路由面板接 live `T_simple` / heuristic（BFF stub → proxy config）

### 4GB 内存备注（仍适用）

详见历史压测表：优先静态前端；PG/Redis 限额；New API `mem_limit`；2GB swap。当前仍为 **SQLite** 单机，内存压力较低。

## Later

- Stripe 正式密钥与对账；邀请欺诈防护加固
- Admin 2FA、角色、审计、毛利看板
- Routing 上线后阈值调优 / 可选 borderline flash classifier；SLA/可用率公示
- 支付通道扩展

## Explicitly not now

- 0.3x 裸价格战
- Fork New API 自带 React admin
- 以 Vercel 作生产托管
- 把 `deepseek-v4.1-flash-eco` 做成公开第二模型

## Docs

- 部署：[`deploy-handoff.md`](./deploy-handoff.md) · [`vps-live.md`](./vps-live.md)
- 路由：[`routing-sidecar-plan.md`](./routing-sidecar-plan.md) · `internal/routing-proxy/`
- Admin：[`admin-dashboard-plan.md`](./admin-dashboard-plan.md) · [`admin-openapi.yaml`](./admin-openapi.yaml)
- 后端：[`backend-runbook.md`](./backend-runbook.md) · [`backend-api-contract.md`](./backend-api-contract.md)
- 支付 / 卡：[`opcpay-integration.md`](./opcpay-integration.md) · [`free-card-billing.md`](./free-card-billing.md)

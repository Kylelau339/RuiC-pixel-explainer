# CacheDeep — 部署与基础架构交接规格书

> 供其他 Agent 存档。已与 Project roadmap 对齐。最后更新：2026-11-15（Asia/Taipei）。

## 审查结论（可用，含修正）

整体方案正确：**Cloudflare 域名 + 野草云 HK VPS + Docker Compose（Caddy / 静态前端 / New API / Postgres / Redis）**，放弃 Vercel 作生产。以下为需写入规格的修正与补充：

| 项 | 说明 |
|----|------|
| 前端形态 | **锁定 Next.js** 为生产前端（营销 + console + admin）。现阶段 Loopsii 静态仅为原型；迁 Next 后可用 `output: 'export'` 静态交 Caddy，或 Node 仅在需要 SSR/Route Handlers 时开小实例。 |
| Compose 组件 | 除 New API 外，生产还需 **CacheDeep Admin BFF**、**failover/vision sidecar**（见 Admin 计划）。 |
| Cloudflare 代理 | `api` 若开橙色云：SSL 模式用 **Full (strict)**；长连接/streaming 异常时改灰云直连试。`www`/`@` 可橙云。 |
| Resend | 忘记密码 / 注册验证信：在 Cloudflare DNS 加 Resend SPF/DKIM；环境变量 `RESEND_API_KEY`。 |
| CAPTCHA | 优先 **Cloudflare Turnstile**（与域名同生态）。 |
| 内存 | 2C/4G 跑 PG+Redis+New API+Caddy+BFF 偏紧：必须 **2GB swap** + Docker memory limit；先 24h 压测。 |
| 付款 | Stripe + OPCPay 框架已在客户 console 计划；生产密钥上线前再填。 |

## 一、域名与 DNS（Cloudflare）

- **注册/托管：** Cloudflare 直接买域名或转入（免费 Anycast DNS、基础 DDoS/WAF）。
- **解析规划：**
  - `@` / `www` → 前端静态（同机 Caddy 或分仓；生产不依赖 Vercel）
  - `api` → VPS IPv4（灰云直连或橙云代理；见上）
- **另加：** Resend 验证记录；Turnstile 站点密钥

## 二、VPS（野草云 LucidaCloud）

| 项 | 规格 |
|----|------|
| 区域 | 香港 AMD 高性能 |
| CPU / RAM / Disk | 2 vCPU (AMD) / 4GB DDR4 / 30GB NVMe |
| 网络 | 500Mbps 峰值；1000GB/月后 6Mbps；BGP；免备案 |
| OS | **Debian 12** |
| 计费 | 约 ¥57/月；新购 3 日内可退；先 24h 路由与压测 |
| **公网 IPv4（已购）** | **83.229.125.201**/24（网关 83.229.125.254） |
| IPv6 | 2001:df1:7880:101::2dd/64 |
| 端口加速 | 大陆首客：SSH 22 开加速；白名单填**客户端公网 IP**，不是 VPS IP |

## 三、Docker Compose 编排

| 服务 | 角色 |
|------|------|
| **Caddy** | 反代 + 自动 HTTPS（Let’s Encrypt） |
| **Next.js frontend** | 锁定 Next；优先 `output: 'export'` 交 Caddy；必要时 standalone 限内存 |
| **New API** | Go 网关：计费、渠道、token、`/v1` |
| **Admin BFF** | CacheDeep 公开定价、活动、通知、邀请、Resend 适配 |
| **Sidecar** | 主备上游 / vision 硬规则 + ComplexityScore 池路由 + sticky（见 `docs/routing-sidecar-plan.md`；stub 已就绪） |
| **PostgreSQL** | 账号、订单、key、余额 |
| **Redis** | 会话、限流、缓存 |

放弃 Vercel 作生产（仅历史测试用 `volt-api`）。

## 四、上线前 Backlog

- [ ] Cloudflare 域名购入 + DNS（`@`/`www`/`api` + Resend + Turnstile）
- [ ] 野草云 VPS Debian 12 + 2GB swap + Docker 内存上限
- [ ] Compose：Caddy + 静态前端 + New API + PG + Redis + BFF
- [ ] HTTPS Full (strict)；`https://api.<domain>/v1`
- [ ] PG/Redis 持久化卷；每日 `pg_dump` → 加密上传 **Cloudflare R2**
- [ ] Stripe / OPCPay 正式密钥；支付对账
- [ ] Resend 域名验证；注册邮箱认证 + 忘记密码
- [ ] Turnstile + 登录限流；邀请刷量防护
- [ ] Admin / 客户 Console 从 mock → live API
- [ ] Admin 2FA；供应商密钥加密 vault
- [ ] 主备 failover sidecar 进生产

## 五、相关文档

- [`roadmap.md`](./roadmap.md)
- [`backend-runbook.md`](./backend-runbook.md)
- [`admin-dashboard-plan.md`](./admin-dashboard-plan.md)
- [`customer-dashboard-plan.md`](./customer-dashboard-plan.md)（若已生成）

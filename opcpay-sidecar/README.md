# CacheDeep pay sidecar (OPCPay + Stripe)

Node 18+ service wrapping [`opcpay`](https://www.npmjs.com/package/opcpay) and Stripe Checkout. Deployed at `/opt/cachedeep/opcpay-sidecar` on the VPS.

## Secrets (never commit / never log values)

| File | Vars |
|------|------|
| `/opt/cachedeep/secrets/opcpay.env` | `opcpay_api_key=…` (chmod 600) — 積分包 point project |
| `/opt/cachedeep/secrets/opcpay-pass.env` | `opcpay_pass_api_key=…` (chmod 600) — 通行證 count project. Unset → pass checkout stays disabled; point flow unchanged |
| `/opt/cachedeep/secrets/opcpay-session.env` | `CD_PAY_SESSION_SECRET=…` (chmod 600) |
| `/opt/cachedeep/secrets/stripe.env` | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` (empty → Stripe Coming soon) |
| `/opt/cachedeep/secrets/site-admin.env` | `CD_SITE_ADMIN_TOKEN=…` (PUT `/api/site-config`) |
| Optional | `/opt/cachedeep/secrets/newapi-admin.env` | `CD_NEWAPI_ADMIN_TOKEN`, `CD_NEWAPI_ADMIN_USER_ID` — New API wallet credit, invite grant lookup, free-card post-credit |

## Routes (Caddy → `127.0.0.1:8790`)

| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/site-config` | Public announcement + cacheHitFree promo + `welcome_deep` (reads `/opt/cachedeep/config/site.json`) |
| PUT | `/api/site-config` | Admin; live write + billing hook (`CacheRatio` for `deepseek-v4.1-flash` and `kimi-k3.2-flash` 0 ↔ 0.02) |
| POST | `/api/auth/register` | Proxy New API register → idempotent welcome `creditNewApiDeep` (`welcome:<userId>`, default 1 Deep; special signup invite e.g. `FEIYU6767` → 5 Deep via `lib/signup-invite.js` / `/opt/cachedeep/config/signup-invites.json`). Email uniqueness via `lib/gmail-normalize.js` (Gmail dots/`+tag`; Outlook/Yahoo/iCloud/Proton `+tag`) before create — 409「此電郵已註冊」. IP rate limit (`lib/auth-rate-limit.js`). API-164. Disposable-domain denylist **reverted** (API-188 follow-up; Kyle「no need block」) — `lib/disposable-email.js` kept unused. |
| POST | `/api/auth/send-verification` | Captcha + 60s OTP cooldown + IP rate limit. `resend_verify` skips captcha only with live captcha grant (`lib/captcha-grant.js`); never honor client `skipCaptcha`. |
| GET/POST | `/api/verification` · `/api/reset_password` | Legacy New API paths — Caddy → sidecar; same captcha/rate gates (API-164). |
| POST | `/api/auth/welcome-credit` | Session/bearer retry claim for welcome trial (no double credit) |
| GET | `/api/public/pricing` | Public list pricing SSOT (`/opt/cachedeep/config/pricing.json`); `Cache-Control: no-store` |
| GET/PUT | `/api/pricing` | Same payload; PUT admin → write SSOT + sync New API `GroupRatio` and the flat `kimi-k3.2-flash` `ModelRatio` |
| POST | `/api/pricing/sync` | Admin; re-PUT `GroupRatio` from current SSOT without editing dollars |
| GET/PUT | `/api/providers` | OpenDesign snapshots (`providers.json`) + local % drain; site-admin token **or** New API admin session |
| POST | `/api/providers/parse-screenshot` | OD dashboard screenshot → Flash vision autofill (`CD_PROVIDERS_CHAT_KEY` or `CD_EXT_TRIAL_KEY`) |
| POST | `/api/providers/parse-countdown` | Relative `6d 1h` → absolute `windowResetsAt` |
| GET | `/api/providers/helper` | Cost vs sell helper (Flash 0.5× / Eco 0.27×, $14/mo) |
| GET | `/api/pay/health` · `/api/pay/` | **Public** liveness only (`ok` + `stripe`); no bypass / notes / `admin_token_present` (API-220) |
| GET | `/api/pay/admin/status` | Admin ops dump (Bearer role≥10 or deprecated shared token) |
| POST | `/api/pay/session` | Bearer + `New-Api-User` → HttpOnly cookie; binds `cd_uid_<auth id>` (mismatched `user_id` → 403; username never mints ledger) |
| GET | `/api/pay/product` | Live `product()` + Deep annotations |
| GET | `/api/pay/capabilities` | Live capabilities |
| GET | `/api/pay/access` | Session → `access(userId)` |
| POST | `/api/pay/purchase` | Session + `sku_id` + idempotency key → Alipay URL |
| POST | `/api/pay/transaction/query` | Poll ≥15s; on `PAID` credit Deep + admin order |
| GET | `/api/pay/stripe/status` | Stripe readiness (no secrets) |
| POST | `/api/pay/stripe/checkout` | Hosted Checkout Session → `{ url }` |
| POST | `/api/stripe/webhook` | Raw body; `checkout.session.completed` → settle |
| POST | `/api/pay/consume` | Idempotent consume |
| GET | `/api/pay/pass/status` | Passes enabled? (`opcpay_pass_api_key` present and `CD_PASS_ENABLED` on). No key value |
| GET | `/api/pay/pass/product` | Session → live OPCPay options mapped to published plans |
| GET | `/api/pay/pass/plans` | Session → the same offered plans with live names and prices |
| GET | `/api/pay/pass/capabilities` | Session → OPCPay pass capabilities |
| POST | `/api/pay/pass/billing-mode` | Session + owned `token_key` → `auto`, `pass_only`, or `payg_only` |
| POST | `/api/pay/pass/purchase` | Session + live `sku_id` → Alipay URL. Return ≠ paid |
| POST | `/api/pay/pass/transaction/query` | Poll ≥15s. `PAID` records the voucher only — does not credit Deep |
| GET | `/api/pay/pass/cards` | Session → 卡包: unused, active, queued, expired, refunded cards |
| POST | `/api/pay/pass/cards/activate` | Session + `card_id` → start or queue that card's window. Idempotent per card |
| GET | `/api/pay/pass/entitlement` | Window, expiry, and plan hard-cap gate |
| GET | `/api/pay/admin/passes/summary` | Admin pass sales, active, expired, failures |
| GET | `/api/pay/admin/passes` | Admin pass ledger list |
| GET | `/api/pay/admin/passes/:id` | Admin pass detail |
| POST | `/api/pay/admin/passes/refund-card` | Admin voids an unused card after refunding it. Activated cards are refused |
| GET | `/api/pay/admin/passes/order-card/:orderId` | The card a pass order paid for, with its state |

The `/api/pay/admin/passes*` routes accept only the admin console's token and refuse forwarded requests. Pass writes record the console operator as `console:<name>`.
| GET | `/api/ext/health` | Extension device trial readiness (+ `bind: true`) |
| POST | `/api/ext/bind` | Login session → mint opaque `cdx_` bind token (server stores sk) |
| GET/POST | `/api/ext/account` | Bind token → account Deep status |
| POST | `/api/ext/unbind` | Revoke bind token |
| POST | `/api/ext/chat` | Bound-account chat proxy (optional SSE) |
| POST | `/api/ext/trial/claim` | Mint/idempotent peek of per-device 1 Deep trial |
| GET/POST | `/api/ext/trial/status` | Remaining trial quota |
| POST | `/api/ext/trial/chat` | Proxy chat with server-only key (`CD_EXT_TRIAL_KEY`); deduct usage. Upstream non-2xx / stream dying before first content → refund (per request id) + `503 {ok:false,error:{code:'upstream_busy'}}` (never `trial_exhausted`/`need_login`, upstream body never forwarded) |
| POST | `/api/ext/trial/revoke` | Site-admin revoke device ledger |
| GET | `/api/admin/route-mix?range=24h\|7d\|30d` | Admin-only flash/eco mix + 命中免計少收 |
| GET | `/api/pay/admin/usage?range=24h\|7d\|30d&username=&p=` | Global usage board with username/email (Admin) |
| GET | `/api/pay/admin/users/:id/usage?range=24h\|7d\|30d` | Per-user usage history + flash/eco split (Admin) |
| GET | `/api/pay/admin/orders` | Finance order JSON feed — **unified admin auth** (see below) |
| GET | `/api/pay/admin/users` | Admin session → list/search New API users |
| GET/PUT | `/api/pay/admin/users/:id` | User detail / edit (email, group, Deep override) |
| GET | `/api/pay/admin/users/:id/orders` | That user’s finance orders |
| POST | `/api/pay/admin/users/:id/credit` | Credit Deep (`{deep, note}`) |
| POST | `/api/pay/admin/users/:id/debit` | Debit Deep |
| POST | `/api/pay/admin/users/:id/manage` | enable/disable (+ operator `password` step-up) |
| GET/POST | `/api/pay/admin/redemptions` | List / create **隨機一次性** New API codes (**Deep** face value) |
| POST | `/api/pay/admin/redemptions/:id/revoke` | Revoke one-shot code |
| GET/POST | `/api/pay/admin/promos` | List / create **共用兌換碼** (`{code,deep,max_uses,name,note}`) |
| POST | `/api/pay/admin/promos/:code/revoke` | Revoke shared promo (blocks new redeems; no clawback) |
| POST | `/api/pay/redeem` | Session → shared promo redeem (once/account; `not_promo` → console falls through to New API topup) |
| GET | `/api/pay/balance` | Server Deep ledger for session user |
| GET | `/api/pay/orders` | Session → console 訂單紀錄 (OPCPay / Stripe / redeem) |
| POST | `/api/pay/redeem-record` | Session → persist 兌換碼 order; **server resolves deep/credit/quota** (ignores client amounts) |
| GET | `/api/user/groups` | **Login required** (Bearer + New-Api-User); proxies New API group ratios |
| GET/POST | `/api/status-history/probe` | Public status check; **IP rate limit + 30s cache** (no unauth upstream hammer) |
| GET | `/api/pay/free-cards` | Session → inviter’s 命中換存卡 list |
| POST | `/api/pay/free-cards/:id/activate` | Activate held card → 3-day window |
| GET | `/api/pay/invitees` | Session → referred users (`inviter_id`); masked email; per-invitee `earnedDeep` / `cardStatus`; `earnings.totalEarnedDeep`; needs `CD_NEWAPI_ADMIN_TOKEN` |
| GET | `/api/pay/invite-program` | Public invite reward program config (`minTopupDeep`, `inviteeBonusDeep`, `firstTopupBonusDeep`) |
| PUT | `/api/pay/invite-program` | Admin session write program (`activeType`, thresholds) |

Also available as `https://api.cachedeep.com/pay/*` and `https://api.cachedeep.com/ext/*`.

### Admin auth matrix (API-220 / P1 #11)

| Surface | Required auth |
|--------|----------------|
| `/api/pay/admin/users*`, `promos`, `redemptions`, `signup-invites`, `free-card-billing`, `invite/*` | **Preferred:** Bearer JWT + `New-Api-User`, New API role ≥ 10 (`requireAdminOrSend`) |
| `/api/pay/admin/orders`, `/api/pay/admin/status` | Same Bearer session **or** deprecated shared `CD_PAY_ADMIN_TOKEN` / `X-CD-Admin-Token` / `?token=` (`requirePayAdminOrSend`) |
| `PUT /api/site-config`, some `/api/providers*` | Site admin token **or** Bearer admin session |

**Rule for new endpoints:** use Bearer + role ≥ 10 only. Do not add new token-only routes. Unauthenticated admin responses share `{ ok:false, error, admin_role_min }`.

**Extension device trial (API-125 / API-177):** secrets `/opt/cachedeep/secrets/ext-trial.env` (`CD_EXT_TRIAL_KEY`, `CD_EXT_DEVICE_SALT`). Ledger `data/ext-devices.json`. **1 Deep = 50 000 quota = $0.10** per hashed `device_id`. No shared trial key in the Chrome extension binary. Soft caps: IP claims/day, **soft_fp claims/day (API-177)**, device/IP chats/day.

**Extension account bind (API-128 / API-177):** `POST /api/ext/bind` with console Bearer + `New-Api-User` → creates New API token `CacheDeep-Extension`, stores sk in `data/ext-binds.json` (chmod 600), returns opaque `cdx_…` only. Official Origin/Referer required when present (`ext_origin_forbidden`); bind mint rate limits per user/IP. Extension never asks user to paste sk- / Endpoint. Chat via `POST /api/ext/chat` + `X-CD-Ext-Token`.

**Invite ladder (API-201):** on `settlePaid`, after pack credit, `paidCumulativeDeep` first cross **≥30** → dual **+5** (`invite_success_inviter/invitee:<inviteeId>`) + tiers **3/5/10** (`invite_tier:<inviterId>:N`). Organic first cross **≥50** still **+10** (`first_topup_bonus`, labeled「首次付費獎勵（全員)」). Dual +5 requires existing inviter bind (New API `inviter_id` or local active/bound); outbox payload alone never invents an inviter (API-244). **Hit-card new grants OFF** (`hitCardEnabled=false`). Refund → freeze ledger + manual clawback. Welcome / FEIYU / redeem never count. No historical backfill.

**Invite free card:** grant on invitee first cumulative **paid** top-up ≥ 50 Deep; billing via post-credit rebate (not global `CacheRatio`). Launch promo `promo.cacheHitFree` stays separate (`CacheRatio=0`).

**Page return / callback is never payment success.** Only `transactionQuery` status `PAID` (then settle). `UNKNOWN` ≠ unpaid.

## Pass admission

`POST /api/pay/pass/redeem` was removed; use `POST /api/pay/pass/cards/activate`. Token ownership is checked through the routing proxy (`/internal/pass/token-owner`), falling back to the caller's own New API session. See `docs/opcpay-integration.md` for the billing flow.

| Variable | Where | Default | Purpose |
|---|---|---|---|
| `CD_PASS_ENABLED` | routing proxy and sidecar | off | Turns on passes. While off, the proxy never calls the sidecar, and the sidecar refuses pass checkout, recovery, and pool refresh even when the pass key is set. |
| `CD_PASS_SIDECAR_URL` | routing proxy | `http://127.0.0.1:8790` | Sidecar base URL for admission and settlement. |
| `CD_PASS_INTERNAL_SECRET` | both | unset | Shared secret for `/internal/pass/*` between containers. Set the same value on both services. Once set it is required even from loopback, and forwarded requests are always refused. |
| `CD_PAY_DATA_DIR` | both | `/opt/cachedeep/opcpay-sidecar/data` on the proxy | Pay data directory. The proxy reads `pass-billing-modes.json` and `pass-active-users.json` from it. |
| `CD_PASS_ADMIT_TIMEOUT_MS` | routing proxy | `4000` | Admission timeout. |
| `CD_PASS_BREAKER_FAILURES` | routing proxy | `3` | Consecutive sidecar failures that open the circuit breaker. |
| `CD_PASS_BREAKER_COOLDOWN_MS` | routing proxy | `5000` | Longest time the breaker stays open before one trial request. |
| `CD_PASS_BREAKER_PROBE_MS` | routing proxy | `500` | Interval of the background health check while the breaker is open. |
| `CD_PASS_OUTAGE_WAIT_MS` | routing proxy | `5000` | How long a protected request waits for the sidecar before 503. `0` refuses at once. |
| `CD_PASS_SETTLE_RETRY_MS` | routing proxy | `2000` | Base delay for retrying failed settle and release calls. |
| `CD_PASS_TOKEN_DB_PATH` | routing proxy | unset | Writable path to the New API SQLite database, used to top up and restore `remain_quota` on limited tokens. |
| `CD_ROUTING_PROXY_URL` | sidecar | `http://127.0.0.1:8788` | Routing proxy used for token ownership and token quota. |
| `CD_PASS_POOL_REFRESH_MS` | sidecar | `60000` | Background refresh interval for pool usage. |
| `CD_PASS_POOL_STALE_MS` | sidecar | `900000` | Age after which pool usage counts as unmeasured. |
| `CD_PASS_ORPHAN_GRACE_MS` | sidecar | `120000` | Wait after a restart before recovering a hold the proxy has not settled. |
| `CD_PASS_USAGE_RETENTION_DAYS` | sidecar | `35` | Days of pass usage kept (minimum 31). |

## Ops

```bash
cd /opt/cachedeep/opcpay-sidecar
docker compose up -d --build
docker compose exec opcpay-sidecar node scripts/discover-product.mjs

# Fast list-price change (no FE rebuild): write SSOT + GroupRatio
node scripts/apply-pricing.mjs --standard-ratio 0.25 --promo-ratio 0.225 --sync
# See docs/pricing-change-architecture.md
```

**Status probe:** `CD_STATUS_PROBE_KEY` should be a capped token on a dedicated non-admin New API user, limited to the public models. An outage email goes out after two failed probes in a row and is retried on the next probe if Resend rejects it. `CD_STATUS_HEARTBEAT_URL` optionally pings an external HTTPS monitor after each scheduled probe. Data files are written with mode 0640.

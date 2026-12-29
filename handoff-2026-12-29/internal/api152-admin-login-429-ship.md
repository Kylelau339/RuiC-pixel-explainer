---
cursor:
  subagentId: "bc-fd285bb6-83f4-5670-9f96-416587834501"
---

# Ship: API-152 — Admin login HTTP 429

Updated: 2026-11-24 (UTC) · **LIVE / UNBLOCKED**

## Symptom

Kyle could not log in to CacheDeep Admin (`https://cachedeep.com/admin/`) — browser got **HTTP 429**. Customer console login still worked.

## Hop that returned 429

| Layer | Role |
|-------|------|
| Cloudflare / Caddy | Pass-through (`via: 1.1 Caddy`, `server: cloudflare`) — **not** the limiter |
| Free-window RPM (`routing-proxy`) | `rpm_enabled: false` — **not** involved (chat `/v1` only) |
| Turnstile | `turnstile_check=false` in New API — **not** the 429 |
| **New API** | **Source** — `CriticalRateLimit` (mark `CT`) on `/api/user/login` (+ refresh/logout/register) |

Proof headers on limited login (direct to `:3001`):

- Status **429**
- **`Retry-After: 1200`** (20 minutes)
- Empty body
- `X-New-Api-Version: v1.0.0-rc.51`

Live GIN before fix (Kyle Admin attempts ~16:15 HKT / 08:15 UTC):

```text
429 | 172.68.211.72 | POST /api/user/login?turnstile=…
```

Same window: sidecar `172.18.0.3` also got many **429** on `GET /api/user/self` and `GET /api/user/` — **GlobalAPIRateLimit** (default 360 / 180s) keyed on the single docker IP used by `opcpay-sidecar` admin-gate / user list.

## Root cause

1. **New API CriticalRateLimit default = 20 requests / 20 minutes / IP** on login **and** `POST /api/user/auth/refresh` (API-150 Admin keepalive uses refresh on boot / 401 / near-expiry).
2. Caddy → New API forwarded the **Cloudflare edge POP IP** as `ClientIP` (trusted RFC1918/`127.0.0.0/8` + `X-Forwarded-For` from CF→origin), so the CT bucket was shared per POP — not per real client. Admin refresh storms + login retries burned that bucket → login 429 while a later console attempt from another POP/time could still succeed.
3. Sidecar Admin proxies shared one docker IP under **GlobalAPIRateLimit 360/180s**, so Admin shell user/self fan-out could 429 independently of free-RPM (which was already off).

**Not** free-window product scope; **not** site-admin token vs session confusion for the login 429 itself.

## Fix (VPS)

Backup: `/opt/cachedeep/backups/api152-admin-login-429-20261124T082929Z/`

| Change | Detail |
|--------|--------|
| Clear buckets | `docker compose up -d --force-recreate new-api` (in-memory limiter; `REDIS_CONN_STRING` empty) |
| `.env` | `CRITICAL_RATE_LIMIT=80`, `CRITICAL_RATE_LIMIT_DURATION=1200`, `GLOBAL_API_RATE_LIMIT=5000`, `GLOBAL_API_RATE_LIMIT_DURATION=180` |
| Caddy `@newapi` | Forward `CF-Connecting-IP` as `X-Real-IP` / `X-Forwarded-For` so CT keys on **real client** |
| Marker | `/opt/cachedeep/config/API152-ADMIN-LOGIN-429.txt` |

No FE overlay. No free-window / OD changes.

## Smoke

| Check | Result |
|-------|--------|
| Public `POST /api/user/login` (wrong pass, Admin Referer) | **200** JSON fail — **not 429** |
| `/admin/`, `/console/` | **200** |
| `/api/admin-gate/check` (no auth) | **401** `missing_session` |
| `/api/user/auth/refresh` (no cookie) | **401** (not 429) |
| Container env | `CRITICAL=80` `GLOBAL=5000` |
| Burst 25 login same IP after raise | all **200** (old threshold was 21 → 429) |
| GIN client IP after Caddy patch | `18.235.67.204` (real egress) vs pre-fix `172.68.x` CF POP |
| 429 count ~1m post-restart | **0** |

Evidence: `media/admin/api152-smoke.json`, `media/admin/api152-caddy-newapi-snippet.txt`

## Kyle action

1. Hard refresh Admin (`https://cachedeep.com/admin/`) — rate-limit memory was cleared; no FE cache bust required.
2. Log in again (console session still fine if already signed in).
3. If 429 returns, wait for `Retry-After` or ping ops — should be rare now (80/20m per real IP).

## Out of scope

- Free-window / `GroupRatio` / RPM ladder product changes
- Raising New API access JWT TTL
- Whole-tree FE stamp flip

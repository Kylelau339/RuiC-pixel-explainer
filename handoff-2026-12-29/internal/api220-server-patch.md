---
cursor:
  subagentId: "bc-dd07a0a2-5df0-5a6f-9156-0a954097f4f8"
---

# API-220 — server.js merge patch (HOLD deploy)

**Status:** **SHIPPED** live (atomic) — see `internal/api220-config-scrub-ship.md`.  
**Owns:** worker `bc-dd07a0a2-5df0-5a6f-9156-0a954097f4f8` · checklist P1 #7/#9/#10/#11 + P2 + XSS residuals  
**Incident (resolved):** earlier half-import of `findRedemptionByCode` crash-looped; final ship used staged contract check + install-all-then-rebuild.  

### Atomic deploy rule (mandatory)

Ship **one** bundle in a single restart: `server.js` + every touched lib (`newapi.js`, `status-history.js`, `free-api-promo.js`, `auth-rate-limit.js`, `public-pay-health.js`, `pay-admin-auth.js`, …). Never scp `server.js` alone. `node --check` the tree on VPS before recreate.

## Already-landed lib modules (safe; no server.js required to exist)

| File | Change |
|------|--------|
| `opcpay-sidecar/lib/public-pay-health.js` | **NEW** — `publicPayHealth`, `resolveRedeemFaceValue`, `publicExtTrialHealth` |
| `opcpay-sidecar/lib/pay-admin-auth.js` | **NEW** — `requireAdminOrSend`, `requirePayAdminOrSend`, `bearerAndUser` |
| `opcpay-sidecar/lib/auth-rate-limit.js` | `AUTH_RATE.statusProbeIp` (default 6/60s) |
| `opcpay-sidecar/lib/free-api-promo.js` | `publicFreeApiPromoSyncStatus()` — no bypass/note/cfg |
| `opcpay-sidecar/lib/status-history.js` | `runCachedLiveProbe()` — 30s cache |
| `opcpay-sidecar/lib/newapi.js` | `findRedemptionByCode(code)` |
| `opcpay-sidecar/README.md` | Admin auth matrix + route notes |

## server.js integration (merge when cleared)

Prefer importing owned modules instead of inline copies:

```js
import { publicPayHealth, resolveRedeemFaceValue, publicExtTrialHealth } from "./lib/public-pay-health.js";
import { requirePayAdminOrSend, requireAdminOrSend, bearerAndUser } from "./lib/pay-admin-auth.js";
import { publicFreeApiPromoSyncStatus } from "./lib/free-api-promo.js";
import { runCachedLiveProbe } from "./lib/status-history.js";
import { findRedemptionByCode, QUOTA_PER_DEEP } from "./lib/newapi.js"; // findRedemption used inside public-pay-health
import { AUTH_RATE, checkAuthRateLimit } from "./lib/auth-rate-limit.js";
```

### P1 #7 — scrub unauth config

1. **`GET /` and `GET /health`** (after `routePath`) → `send(200, publicPayHealth())` only.  
   Must **not** return `rpm_bypass_*`, `note`, `admin_token_present`, `free_api_promo.resolve.cfg`, settle_recover dump.
2. **`GET /admin/status`** (new) → `requirePayAdminOrSend` then ops dump; use `publicFreeApiPromoSyncStatus()` (still no bypass lists).
3. **`GET /api/ext` / `/health`** → `publicExtTrialHealth({...})` — drop `claims_per_*`, `anti_abuse`, `trial_quota` if desired.
4. **`GET /api/site-config`** — already uses `publicFreeApiPromo()`; leave alone.
5. **`GET /api/auth/`** — captcha sitekey stays public (needed by widget).

### P1 #9 — redeem-record server amounts

In `POST /redeem-record`, after session + code validation (`requireSafeToken` if present):

```js
const face = await resolveRedeemFaceValue(code);
if (!face) return send(400, { ok:false, error:"unknown_code_value", ... });
recordRedeemOrder({ userId, code, creditUsd: face.creditUsd, deep: face.deep, quota: face.quota });
// ignore body.deep / credit_usd / quota
```

### P1 #10 — status-history/probe

Replace raw `runAndRecordProbe("live_check")` with:

```js
const rl = checkAuthRateLimit("status_probe", clientIp(req), AUTH_RATE.statusProbeIp);
if (!rl.ok) return send(429, { ok:false, error:"rate_limited", ... });
const result = await runCachedLiveProbe("live_check");
```

Keep `GET /api/status-history` history public (read-only). Cron still uses `runAndRecordProbe`.

### P1 #11 — unify admin auth

- Document matrix (see `pay-admin-auth.js` `ADMIN_AUTH_MATRIX_DOC` + README).
- `/admin/orders` → `requirePayAdminOrSend` (same 401 shape as other admin).
- Prefer Bearer role≥10 for all new `/admin/*`; token deprecated.

### P2 — headers + groups

**Caddy** (not applied; hold until clear):

www `@newapi` and api host `handle /api*` — add:

```
header_down -X-New-Api-Version
header_down -X-Oneapi-Request-Id
header_down -X-One-Api-Request-Id
header_down -X-Request-Id
```

(`/v1*` already strips these.)

www + api — before New API `/api*`:

```
handle /api/user/groups* {
  reverse_proxy 127.0.0.1:8790
}
```

**Sidecar** — login-gate handler at top of `handler()`:

```js
if (req.method === "GET" && (rawPath === "/api/user/groups" || rawPath === "/user/groups")) {
  // fetchSelfAsUser → proxy newApiBase()/api/user/groups
}
```

## Note on concurrent server.js state

When freeze started, store `server.js` already contained inline copies of several API-220 helpers (possibly mixed with sibling P0 work like `requireSafeToken`). On merge clearance:

1. Diff store `server.js` vs VPS `/opt/cachedeep/opcpay-sidecar/server.js`.
2. Prefer owned `lib/public-pay-health.js` + `lib/pay-admin-auth.js` imports; delete duplicate inlines.
3. `node --check` then deploy; smoke `/api/pay/health` (public, scrubbed) + `/api/status` (headers) + probe rate limit.

## Deploy checklist (after clear only)

- [ ] Syntax OK on full sidecar
- [ ] `cachedeep-opcpay` healthy before scp
- [ ] Backup `server.js` + libs + Caddyfile
- [ ] Smoke: `GET /api/pay/health` has no `bypass`/`note`/`admin_token`
- [ ] Smoke: `GET /api/pay/` same scrub
- [ ] Smoke: public `/api/status` strips `X-New-Api-Version`
- [ ] Smoke: unauth `/api/user/groups` → 401
- [ ] Smoke: `/api/status-history` still 200; probe still works with cache
- [ ] Do **not** break public health / overlay RTT

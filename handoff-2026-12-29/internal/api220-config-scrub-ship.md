---
cursor:
  subagentId: "bc-dd07a0a2-5df0-5a6f-9156-0a954097f4f8"
---

# API-220 — Config scrub + admin/probe harden (shipped)

**When:** 2026-11-28 (Asia/Taipei)  
**Live:** `cachedeep-opcpay` healthy after atomic deploy  
**Backup:** `/opt/cachedeep/backups/opcpay-api220-20261128T135642Z/`

## Scope landed

| Item | Result |
|------|--------|
| P1 #7 scrub unauth `/api/pay/`, `/ext`, site-config | Public pay health = `{ok,service,stripe}` only; ext drops abuse caps; site-config already clean |
| P1 #9 redeem-record | Server `resolveRedeemFaceValue` (promo → New API redemption); ignores client deep/credit/quota |
| P1 #10 probe | IP rate limit (`statusProbeIp` 6/60s) + 30s `runCachedLiveProbe` cache |
| P1 #11 admin auth | Unified `requirePayAdminOrSend`; same 401 shape |
| XSS residuals | **No fail-open** when admin token unset; **no `?token=`**; probe hardened |
| P2 headers | Caddy strips `X-New-Api-Version` / `X-Oneapi-Request-Id` on www `@newapi` + api `/api*` |
| P2 groups | `/api/user/groups*` → sidecar login gate (401 unauth) |

## Kept P0 wires

`claimedUserMatchesAuth`, `checkSendCodeRateLimits`, `requireSafeToken` / order-id-validate, `getSlideCaptchaStats`.

## Atomic deploy rule (applied)

Staged under `/tmp/api220-stage`, verified export/import contract, then installed **all** of:

- `server.js`
- `lib/{newapi,status-history,free-api-promo,auth-rate-limit,public-pay-health,pay-admin-auth}.js`
- `Caddyfile` (host rewrite + **container recreate** — bind-mount inode was stale until `docker rm` + up)

## Smoke (live)

| Check | Result |
|-------|--------|
| `GET /api/pay/health` | 200 scrubbed; no bypass/note/admin_token |
| `GET /api/pay/` | same |
| `GET /api/ext` | 200; no claims_per_* / anti_abuse |
| `GET /api/pay/admin/orders` unauth | 401 `{ok:false,error,admin_role_min}` |
| `?token=nope` | 401 (query token dead) |
| `GET /api/user/groups` unauth | 401 `missing_session` |
| probe ×2 | 200; second `cached:true` |
| `/api/status` headers | no `X-New-Api-Version` / Oneapi id |
| opcpay container | healthy |

## Files

- Patch notes: `internal/api220-server-patch.md`
- Owned libs: `opcpay-sidecar/lib/public-pay-health.js`, `pay-admin-auth.js`
- Merged: `opcpay-sidecar/server.js` (+ lib helpers)
- Caddy: `internal/caddy/Caddyfile` / `caddy-Caddyfile.prod`

## Bugbot follow-up (live + PR)

| Finding | Fix |
|---------|-----|
| Trial read untrusted `x-cd-remote-host` | Pass `x-cd-remote-ip` (Caddy `{remote_host}`) |
| `findRedemptionByCode` stops early on bare-array pages | Scan while page full; up to 50×100; don’t treat page-length as global total |

PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/17

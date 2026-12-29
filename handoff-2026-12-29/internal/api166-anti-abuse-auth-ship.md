---
cursor:
  subagentId: "bc-673862ae-591b-59f5-87c1-239a71f0c500"
---

# Ship: API-166 — Anti-abuse auth session

Updated: 2026-11-27 (Asia/Taipei) · **LIVE**

## Scope

Audit + harden: refresh fixation, cookie scope/SameSite/Secure, logout revoke, post-register fixation, CriticalRateLimit sharing, stolen access JWT window. Preserve API-159b sticky login. Prefer New API env + Caddy + console-api soft edges. VPS overlay-only.

## Audit summary

| Finding | Severity | Action |
|---------|----------|--------|
| Refresh cookies lacked `Secure`; OriginGuard off (`SESSION_COOKIE_SECURE` unset) | High (CSRF / cookie on non-HTTPS) | **Shipped** Secure + TRUSTED_URL |
| CriticalRateLimit still shared login↔refresh (upstream #7783); was 80/20m | Med (NAT / reload storms) | Soft bump **120**; FE boot skip when JWT fresh + hint |
| Logout revoke works; FE 409 mismatch could skip revoke | Med | Logout retries without sid |
| Register→login mints new session (OK); no revoke-others | Low | Soft revoke-others after register login + password change |
| Access JWT in `localStorage` ≤15m (XSS theft window) | Med residual | No TTL bump; document; password revoke-others |
| Cookie Path/SameSite=Strict / host-only | OK | Unchanged |
| Refresh rotation / fixation resistance (upstream) | OK | Unchanged |
| Caddy CF-Connecting-IP (API-152) | OK | Unchanged |
| API-159b `?auth=` no wipe / soft 429 | Must keep | Boot skip only when clearly fresh + hint |

## Shipped

### New API env (recreate)

```env
SESSION_COOKIE_SECURE=true
SESSION_COOKIE_TRUSTED_URL=https://cachedeep.com,https://www.cachedeep.com
CRITICAL_RATE_LIMIT=120
```

Backup: `/opt/cachedeep/backups/api166-20261127T131226Z/`  
Marker: `/opt/cachedeep/config/API166-ANTI-ABUSE-AUTH.txt`

### FE overlay (`?v=api166`)

| File | Change |
|------|--------|
| `volt/console-api.js` | `hasSessionHint`, boot CT-saving skip, logout 409 retry, `revokeOtherSessions`, password-change revoke |
| `volt/console-app.js` | revoke-others after register→login; `clearPaySession` on logout |
| `volt/console-payments.js` | `clearPaySession` |
| `volt/admin.js` / `admin-live.js` | import `console-api.js?v=api166` |
| `console/index.html` / `admin/index.html` | cache bust api166 |

md5 (live): `console-api.js` `d639f659…` · `console-app.js` `6b4d48c5…` · `console-payments.js` `d25c729a…`  
Symlink stamp unchanged: `frontend-next-20261123-api141-auth-fit-motion`.

Store mirrors: `internal/cachedeep-web/public` + `out` + `frontend-template`.

## Smoke

| Check | Result |
|-------|--------|
| Login cookies | `HttpOnly; Secure; SameSite=Strict` |
| Refresh + Origin | 200 |
| Refresh no Origin | 403 `AUTH_ORIGIN_FORBIDDEN` |
| Refresh + Referer | 200 |
| revoke-others | 200 `revoked_count:0` (single session) |
| Logout | `revoked_sid` + cookies cleared Secure |
| Refresh after logout | 401 |
| Public assets `?v=api166` | 200 |

Evidence: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api166-smoke.json`, `…/api166-asset-proof.txt`  
User doc: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/anti-abuse-auth.md`

Temp users `api166*` disabled in New API DB after probe.

## Prefs

`preferences.md` — Console session refresh bullet: Secure cookie + OriginGuard + api166 soft edges.

## Out of scope

- Upstream CT split (login vs refresh)
- Moving access JWT to memory-only
- Enforcing CSP (still Report-Only)
- Access JWT TTL bump
- RuiC-pixel-explainer git PR (auth lives in store + VPS overlay, not that repo)

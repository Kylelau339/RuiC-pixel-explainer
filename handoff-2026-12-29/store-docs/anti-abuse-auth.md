# Anti-abuse — auth session / cookie / CSRF / token theft

Updated: 2026-11-27 (Asia/Taipei) · **LIVE (API-166)**

Owns the New API panel auth surface used by CacheDeep console + Admin: refresh fixation, cookie scope, SameSite/Secure, logout revoke, post-register session hygiene, CriticalRateLimit sharing, and stolen access-JWT window. Prior: API-123 refresh, API-150 Admin keepalive, API-152 rate-limit IP fix, API-159b sticky login (do not regress).

## Model (unchanged by design)

| Piece | Value | Notes |
|-------|-------|-------|
| Access JWT | **15m** | Do **not** bump TTL. Bearer in FE `localStorage` (`cachedeep-newapi-session-v1`). |
| Refresh cookie | **≤30d** | `new_api_refresh`, HttpOnly, `Path=/api/user/auth`, `SameSite=Strict`, **Secure** (API-166) |
| Hint cookie | same TTL | `new_api_has_session=1`, `Path=/`, non-HttpOnly, **Secure** |
| Server session | `user_sessions` | Revoke on logout / password / auth_version bump |

Console + Admin use same-origin `https://cachedeep.com` → Caddy `/api/user*` → New API. Refresh/login/logout use `credentials: "include"`. Sticky login (API-159b): never clear session on `?auth=`; soft-fail 429/network on boot refresh.

## Findings → hardenings (API-166)

| Surface | Pre-API-166 | Ship |
|---------|-------------|------|
| **Cookie Secure / CSRF** | `SESSION_COOKIE_SECURE` unset → cookies **without** `Secure`; refresh/logout OriginGuard **off** | `SESSION_COOKIE_SECURE=true` + `SESSION_COOKIE_TRUSTED_URL=https://cachedeep.com,https://www.cachedeep.com` → Secure cookies + Origin/Referer guard (`AUTH_ORIGIN_FORBIDDEN` without) |
| **Refresh fixation** | Server rotates refresh each use; replay after grace revokes | Unchanged (upstream sound). FE already handles `409 AUTH_SESSION_MISMATCH` on refresh |
| **Cookie scope** | Host-only apex, narrow Path, SameSite=Strict | Kept; Secure added. No `Domain=` broaden |
| **Logout revoke** | Server revokes sid + clears cookies | Verified. FE logout retries without `X-Auth-Session` on 409. Also clears pay cookie (`/api/pay/session/logout`) |
| **Register fixation** | Register (sidecar) then `loginUser` mints new session/cookie | Soft: `revokeOtherSessions()` after register→login |
| **CriticalRateLimit shared** | login+register+refresh+logout share one IP bucket (upstream #7783). API-152: 80/20m + real client IP via CF | Soft: **120**/20m; FE boot skips refresh when JWT clearly fresh + `has_session` hint (saves CT without wiping sticky) |
| **Stolen access JWT** | ≤15m XSS/`localStorage` window (upstream SPA keeps JWT in memory only) | No TTL bump. Password change → `revokeOtherSessions`. Residual XSS → CSP Report-Only already on Caddy; enforcing CSP = later |

## Live config

```env
SESSION_COOKIE_SECURE=true
SESSION_COOKIE_TRUSTED_URL=https://cachedeep.com,https://www.cachedeep.com
CRITICAL_RATE_LIMIT=120
CRITICAL_RATE_LIMIT_DURATION=1200
GLOBAL_API_RATE_LIMIT=5000
GLOBAL_API_RATE_LIMIT_DURATION=180
```

Caddy `@newapi` still forwards `CF-Connecting-IP` as client IP (API-152). Marker: `/opt/cachedeep/config/API166-ANTI-ABUSE-AUTH.txt`.

## FE soft edges (`?v=api166`)

| File | Change |
|------|--------|
| `volt/console-api.js` | `hasSessionHint`; boot skip when fresh+hint; logout 409 retry; `revokeOtherSessions`; password-change revoke-others |
| `volt/console-app.js` | revoke-others after register login; `clearPaySession` on logout |
| `volt/console-payments.js` | `clearPaySession` → `POST /api/pay/session/logout` |
| Admin | imports `console-api.js?v=api166` (shared boot/logout helpers) |

Trees mirrored: `cachedeep-web/public` + `out` + `frontend-template`. Overlay-only on VPS (symlink stamp unchanged).

## Smoke (2026-11-27)

| Check | Result |
|-------|--------|
| Login Set-Cookie | `HttpOnly; Secure; SameSite=Strict` |
| Refresh + `Origin: https://cachedeep.com` | 200 |
| Refresh no Origin | **403** `AUTH_ORIGIN_FORBIDDEN` |
| Refresh + Referer fallback | 200 |
| Logout | `revoked_sid` + cookie cleared |
| Refresh after logout | **401** |
| FE `console-*.js?v=api166` | 200; helpers present |

Evidence: `media/console/api166-smoke.json`, `media/console/api166-asset-proof.txt`. Ship note: `internal/api166-anti-abuse-auth-ship.md`.

## Ops / mainland UX

1. Hard refresh console/Admin so `?v=api166` loads.
2. Existing sessions: next successful refresh/login rewrites cookies with `Secure` (HTTPS-only). Sticky path (API-159b) preserved — boot still refreshes when near expiry or hint missing.
3. Do **not** point Admin SPA at `api.cachedeep.com` (prefs). Tunnel for stock Admin only.

## Out of scope / residual

- Upstream still shares CriticalRateLimit across login+refresh (need New API split; track #7783).
- Access JWT remains in `localStorage` (XSS ≤15m) — memory-only migration is a larger FE change; deferred to avoid sticky-login risk.
- Enforcing CSP (currently Report-Only).
- Redis-backed CT (live uses in-memory limiter; recreate clears buckets).

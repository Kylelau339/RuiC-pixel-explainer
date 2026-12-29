---
cursor:
  subagentId: "bc-b66288d4-7990-503b-997b-b512d48bd0ac"
---

# Ship: API-123 — Console auto session refresh

Updated: 2026-11-20 (UTC) · **COMPLETE**

## Goal

Stop forced password re-login every ~15m by implementing New API refresh in the console FE. **No access JWT TTL bump** (15m intentional; server session already 30d). Diagnosis: `internal/api122-relogin-diagnosis.md`.

## Change

| Piece | Detail |
|-------|--------|
| `console-api.js` | `credentials: "include"` on login / refresh / logout; persist `sid`; `refreshAccessToken` → `POST /api/user/auth/refresh` + `X-Auth-Session`; `bootSessionRefresh` / `scheduleProactiveRefresh` (~60s before expiry); `apiFetch` retries once after refresh on 401; `clearApiSession` only when refresh cannot restore |
| Logout | `POST /api/user/auth/logout` with cookie + optional Bearer/`X-Auth-Session` |
| `console-app.js` | Boot calls `bootSessionRefresh()` before `refreshFromApi`; cache bust `?v=api123` |
| Trees | `cachedeep-web/public` + `out` + `frontend-template` mirrored |

## Deploy

| Item | Value |
|------|-------|
| Mounted stamp | `/opt/cachedeep/frontend-next-20261118-052440-api104scrub3` |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp (unchanged) |
| Method | In-place copy of `volt/console-api.js`, `volt/console-app.js`, `console/index.html` + **caddy reload only** |
| Cache bust | `console-app.js?v=api123` (live `/console/`) |
| md5 | `console-api.js` `9c4eba22c05f898e34b9e7fd4909af47` · `console-app.js` `554a39efab1ce0a0dfc3d4b7e83058c4` |

## Smoke (VPS → `https://cachedeep.com`, 2026-11-20)

Synthetic user `api123smoke3982` (admin-created):

| Step | Result |
|------|--------|
| Login w/ cookie jar | `access_token` + `session.sid` + `Set-Cookie` `new_api_refresh` (HttpOnly, `Path=/api/user/auth`) + `new_api_has_session=1` |
| Immediate `POST /api/user/auth/refresh` | **success**; cookie rotated; new access JWT |
| `GET /api/user/self` (new Bearer) | **success** |
| Wait past `access_expires_at` (~15m) | Expired Bearer → **401** `AUTH_TOKEN_EXPIRED` |
| Refresh again (cookie only) | **success**; new `access_expires_at` |
| `GET /api/user/self` after refresh | **success** — stayed logged in **without password** |

Public assets: `GET /volt/console-api.js?v=api123` 200; contains `auth/refresh`; console HTML loads `?v=api123`.

## Prefs

`preferences.md` — **Console session refresh (live)** bullet added.

## Out of scope

- No New API access JWT TTL change
- No `SESSION_COOKIE_SECURE` / `SESSION_COOKIE_TRUSTED_URL` hardening (optional follow-up from API-122)
- Pay cookie / `console-payments.js` unchanged
- Empty stamp / force-recreate avoided

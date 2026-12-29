---
cursor:
  subagentId: "bc-188bc688-08e5-5e1e-830d-e3569e1be31f"
---

# Ship: API-150 — Admin session keepalive

Updated: 2026-11-23 (UTC) · **COMPLETE**

## Goal

Stop Admin「登入已失效」when the New API **15m** access JWT expires while the 30d HttpOnly refresh session is still valid. Same pattern as console API-123 — **no access JWT TTL bump**.

## How it stays logged in

| Lever | Behavior |
|-------|----------|
| Shared session | Admin reads `cachedeep-newapi-session-v1` (same key as console) |
| credentials | `include` on admin-gate / self / pay-admin / route-mix / refresh |
| Boot | `bootSessionRefresh()` before `assertAdminAccess` |
| Before expiry | `ensureAccessToken` + `scheduleProactiveRefresh` (~60s early) via `console-api.js` |
| On 401 | `refreshAccessToken` → retry gate / `payAdminFetch` / route-mix once |
| Clear | Only when refresh fails **and** access already expired (`bootSessionRefresh` / console-api) |

## Change

| File | Detail |
|------|--------|
| `volt/admin.js` | Import `bootSessionRefresh` / `ensureAccessToken` / `refreshAccessToken` / `scheduleProactiveRefresh` from `console-api.js`; gate check retries after refresh; boot refreshes first |
| `volt/admin-live.js` | `ensureAccessToken` before fetch; 401 → refresh → retry; `credentials: "include"` |
| `admin/index.html` (+ template `admin.html`) | Cache bust `admin.js?v=api150` |
| Trees | `cachedeep-web/public` + `out` + `frontend-template` mirrored |
| admin-gate sidecar | Unchanged (validates Bearer; FE renews JWT client-side) |

## Deploy (overlay-only)

| Item | Value |
|------|-------|
| Live symlink | `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (**unchanged**) |
| Method | In-place copy of `volt/admin.js`, `volt/admin-live.js`, `admin/index.html` + marker `API150-ADMIN-SESSION.txt` + Caddy reload |
| Cache bust | `admin.js?v=api150` |
| md5 | `admin.js` `6f7b6aa3f2044bbbf1e25ba062b22d86` · `admin-live.js` `6c230dfd003d173ff2b7f61a02498813` |
| Backups on live | `*.bak-api150` beside overlaid files |

## Smoke

### API (VPS → `https://cachedeep.com`, 2026-11-23)

Temp admin `api150keepalive` (role=10; **disabled after test**):

| Step | Result |
|------|--------|
| Login w/ cookie jar | `access_token` + `session.sid` + session cookies |
| `POST /api/user/auth/refresh` (+ `X-Auth-Session`) | **success** |
| `GET /api/admin-gate/check` (new Bearer) | **200** `ok` role=10 |
| Cookie-only refresh again | **success**; new access JWT |
| Gate with new Bearer | **200** `ok` |

Evidence: `media/admin/api150-smoke.json`, `media/admin/api150-asset-proof.txt`

### Browser

| Check | Result |
|-------|--------|
| Console login | Signed in as `api150keepalive` |
| `/admin/` | Admin shell (Users table); **no**「登入已失效」 |
| Soft reload `/admin/` | Still Admin shell; `admin.js?v=api150` 200; gate/route-mix 200 |
| Video | `media/admin/api150-admin-keepalive-login-to-reload.webm` |

Screenshots: `api150-console-logged-in.png`, `api150-admin-after-gate.png`, `api150-admin-after-reload.png`

Note: nav pill still shows `BFF · mock local` after `tryHydrateFromBff` overwrites the post-gate `admin · …` label — pre-existing, out of scope.

## Out of scope

- No New API access JWT TTL change
- No admin-gate server refresh endpoint
- No BFF status-pill copy fix
- No whole-tree stamp flip

## Prefs follow-up (coordinator)

Recommend adding preferences bullet: **Admin session refresh (live)** — same 15m JWT + boot/pre-expiry/401 refresh as console; see this ship note.

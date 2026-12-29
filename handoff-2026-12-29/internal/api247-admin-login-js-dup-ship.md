---
cursor:
  subagentId: "bc-13f7cfef-7014-5411-84df-36d8c3d645c4"
---

# Ship: API-247 — Admin `/admin` unreachable (JS SyntaxError)

Updated: 2026-12-08 ~15:30 Asia/Taipei · **LIVE fixed · PR open · do not merge unless Kyle asks**

## Symptom

Kyle: 入唔到 `/admin` 後台. Page HTML 200, but Admin shell never unlocked past the gate.

## Root cause

`/volt/admin.js` had a **duplicate top-level** declaration:

```js
const HIT_RANGE_TO_ROUTE = { day: "24h", week: "7d" };
/** Ops「平均快取命中率」日／週 → route-mix window. */
const HIT_RANGE_TO_ROUTE = { day: "24h", week: "7d" };
```

Browser → `Uncaught SyntaxError: Identifier 'HIT_RANGE_TO_ROUTE' has already been declared` → module never runs → `/api/admin-gate/check` never consulted → gate stays forever on static HTML even with a valid admin console session.

Likely introduced when API-233 hit-rate range mapping was layered onto Ops route-mix constants (duplicate left in place).

## Not the cause

| Check | Result |
|-------|--------|
| `GET https://cachedeep.com/admin` / `/admin/` | **200** HTML |
| Caddy `@adminHtml` + `/api/admin*` → `:8790` | OK |
| Login API `POST /api/user/login` | **200** JSON fail (not 429/500) |
| Cloudflare cache | DYNAMIC for HTML; JS busted via `?v=api247` |
| `api.cachedeep.com/admin` | **403** by design |
| Turnstile / New API CT 429 | No live 429 on login in recent window |

## Fix (LIVE, surgical — no wipe)

| Item | Value |
|------|-------|
| Stamp | `20261208T072652Z` |
| Marker | `/opt/cachedeep/config/API247-ADMIN-JS-DUP.txt` |
| Backup | `/opt/cachedeep/backups/api247-admin-js-dup-20261208T072652Z/` |
| Change | Remove duplicate `const HIT_RANGE_TO_ROUTE`; keep commented one |
| FE | `admin.js?v=api247` + `admin.css?v=api247` |
| `server.js` | **unchanged** |

## Protecteds (post-fix)

| Keep | Status |
|------|--------|
| `GET /api/admin/detectors` | present · unauth **401** · auth **200** (`ok`, concurrency, upstream) |
| `/api/pay/admin/usage` 數據看板 | present · unauth **401** (not 404) |
| `@euploading.com` denylist | **403** `disposable_email_blocked` |
| `site.json` `welcome_deep` | **1** · welcomeDeep form still in Admin HTML |
| Assert | `assert-admin-detectors-route.sh` → **OK (detectors + usage board)** |

## After fix (browser)

- SyntaxError **gone**
- Gate message updates via JS:「尚未登入。請先在控制台以 admin／root 帳號登入。」
- Login path unblocked from FE: hard-refresh `/admin/` → console login as admin/root → reopen `/admin/`

## Media

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api247-before-gate-full.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api247-before-gate-viewport.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api247-before-console-errors.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api247-before-admin-load.webm`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api247-after-gate-load.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api247-after-recheck.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api247-console-login.png`

## Kyle action

1. Hard refresh `https://cachedeep.com/admin/` (must load `admin.js?v=api247`).
2. Sign in at `/console/` with admin／root, then open `/admin/` again — shell should unlock.
3. Do not merge PR unless you ask; LIVE already fixed via overlay.

## Out of scope

- No password reset
- No server.js / denylist / welcome_deep / detectors route edits
- CSP block of Cloudflare Insights beacon (pre-existing, harmless)

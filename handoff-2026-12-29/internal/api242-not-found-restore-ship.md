---
cursor:
  subagentId: "bc-94c58540-3d59-522d-a703-b50dbd51d056"
---

# API-242 — `not_found` restore (Kyle screenshot 2026-12-06)

**When:** 2026-12-06 ~21:28 Asia/Taipei  
**LIVE:** `admin.js?v=api242v` · detectors **200** · denylist still **403** on `@euploading.com`  
**Do not merge** unless Kyle asks.

## Root cause

**API-188 euploading denylist / register-gate LIVE ship** wiped `GET /api/admin/detectors` again.

| Evidence | Detail |
|----------|--------|
| Kyle UI | OD／上游 `讀取失敗：not_found` · 服務狀態 `偵測器：not_found` |
| LIVE curl | `404 {"error":"not_found","path":"/api/admin/detectors"}` |
| LIVE `server.js` mtime | `2026-12-05T15:54:34Z` — **no** `buildAdminDetectors` |
| FE | Still `api242u` with detectors JS (so UI correctly showed `not_found`) |
| Clobber trail | `api188-euploading-reenable` 15:33 → `denylist-reenable` 15:34 → `register-bypass` bak 15:45 still had detectors → LIVE write **15:54** lost detectors |
| Config note | `/opt/cachedeep/config/API188-EUPLOADING-FARM.txt` — denylist re-enabled `2026-12-05T15:36:12Z` |

Same failure mode as API-240/243: surgical `server.js` replace without carrying the detectors route. Caddy `/api/admin*` → `:8790` was fine.

## Fix (denylist preserved)

1. Re-inserted `import { buildAdminDetectors }` + `adminPath === "/detectors"` into **current** LIVE `server.js` (API-188 register gate untouched).
2. Rebuilt `cachedeep-opcpay`.
3. Pin FE `?v=api242v`.
4. Added `/opt/cachedeep/opcpay-sidecar/scripts/assert-admin-detectors-route.sh` (repo: `opcpay-sidecar/scripts/…`) — fails if route missing or live probe ≠ 200.
5. Backup: `/opt/cachedeep/backups/api242-not-found-restore-20261206T132831Z/`

## LIVE proof

```json
{
  "ok": true,
  "at": "2026-12-06T13:28:48.456Z",
  "concurrency": { "active": 1, "limit": 20, "level": "ok", "label": "正常" },
  "upstream_channels": { "active": 2, "exhausted": 3, "total": 5 },
  "server": { "overall": "ok", "services": ["routing-proxy:ok","new-api:ok","opcpay-sidecar:ok","caddy:ok"] }
}
```

Denylist smoke: `POST /api/user/register` `@euploading.com` → **403** `disposable_email_blocked`.

UI (`api242v`): OD `0/20` · 上游 `2/5` · 服務狀態 routing/new-api/opcpay/caddy ok.

Screens: `media/admin/api242-not-found-restore-{od,upstream,server,ops-full}.png`  
JSON: `media/admin/api242-not-found-restore-detectors.json`

## Harden for next deploy

Run after every sidecar `server.js` edit / compose recreate:

```bash
bash /opt/cachedeep/opcpay-sidecar/scripts/assert-admin-detectors-route.sh
```

Repo: `npm run assert:detectors` in `opcpay-sidecar/`.

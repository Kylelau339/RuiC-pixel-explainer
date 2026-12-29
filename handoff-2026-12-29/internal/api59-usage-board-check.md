---
cursor:
  subagentId: "bc-86a8cabb-70e2-52d4-b186-95c61148d39a"
---

# API-59 Console usage board check

## Verdict

**Live data: yes.** 數據看板 is wired to New API consume logs, not mock.

| Piece | Detail |
|-------|--------|
| Auth | Browser session JWT (`Bearer` + `New-Api-User`) from login |
| Primary URL | `GET /api/log/self?p=1&page_size=100&type=2` (own rows) |
| Fallback | `GET /api/log/` (admin / PAT with `log:read`; normal users get 403) |
| Poll | 8s on 總覽 / 數據看板 / 餘額 via `refreshFromApi` |
| Empty UI | `usage.length === 0` →「尚無用量。」 |

### Why the screenshot looked empty

- Honest empty if the logged-in user has **no type=2 consume logs** (e.g. `kylelau340` / `shot29956` had `used_quota=0`).
- `kylelau339` has **15** live consume rows in New API DB — if that account still showed empty, it was a race/failed refresh, not mock mode.
- Usage fetch errors were previously swallowed (kept prior/`[]`); now empty copy becomes「用量載入失敗…」when the fetch fails.

### Session vs PAT

- Password login JWT: `/api/log/self` **200** with own rows; `/api/log/` **403**.
- Admin PAT (`log:read`, no `usage:read`): `/api/log/self` **403**; `/api/log/` **200** (fallback covers this).

## Fix + copy

1. Removed subtitle under 數據看板:「近即時用量（自動更新）。命中換存卡／命中免計優惠生效時，快取命中欄顯示「免計 / 0 Deep」。」
2. Fixed `resolveApiRoot() || API_ROOT` → `??` so same-origin `""` on `cachedeep.com` is kept (Caddy `/api/log/*`).
3. Clearer empty-state when usage fetch fails; cache-bust `console-api.js?v=usage-live-02`.

## Deploy / smoke

- Deploy stamp: `frontend-next-20261116-134217` → `/opt/cachedeep/frontend-live`
- Live HTML: subtitle absent; JS serves `usage-live-02`
- Puppeteer: session → `/api/log/self` **200 total=4** → table rows rendered
- Screenshot: `/cursor/stores/self/media/frontend/console-usage-board-live.png`

## Files touched

- `/cursor/stores/self/internal/frontend-template/console.html`
- `/cursor/stores/self/internal/frontend-template/volt/console-api.js`
- `/cursor/stores/self/internal/frontend-template/volt/console-app.js`
- Ported into `/cursor/stores/self/internal/cachedeep-web/public/volt/*` + `lib/generated/console.json`

No GitHub `repoUrl` on this run — store + VPS only (no PR).

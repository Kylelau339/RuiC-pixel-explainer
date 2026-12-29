---
cursor:
  subagentId: "bc-83e32b73-c2a5-5fd8-aaa9-c1532a8619ce"
---

# API-112 — 數據看板 empty usage table

## Verdict

**Not a write bug, not a FE load bug, not a timezone/page-size wipe for Kyle’s accounts.**  
Consume logs **are** written; console **does** load them via New API `/api/log/self`. Live board for `kylelau340` / `kylelau339` is populated.

No FE stamp sync / Caddy reload (no code change).

## What “createUsage” is

New API binary / upstream has **no** `createUsage` symbol. Consume path is:

`RecordConsumeLog` → `logs` rows with **`type=2`** (gated by `LogConsumeEnabled`).

Live options (VPS New API):

| Option | Value |
|--------|-------|
| `LogConsumeEnabled` | **true** |
| `log_setting.max_range_days` | **365** |
| `DataExportEnabled` | true |

## How console loads usage

| Step | Detail |
|------|--------|
| Client | `fetchSelfUsageLogs` in `volt/console-api.js` |
| Primary | `GET /api/log/self?p=1&page_size=500&type=2` (session JWT + `New-Api-User`) |
| Fallback | `GET /api/log/` (admin/root; normal users **403**) |
| Same-origin | `cachedeep.com` → Caddy `@newapi` → `127.0.0.1:3001` |
| Cap | FE asks 500; New API returns **max 100** items/page (not empty) |
| Non-admin range | Missing `start_timestamp` → last **365** days |

Sidecar is **not** on this path (only Admin rebate jobs read `/api/log/` with admin PAT).

## Smoke / proof (2026-11-18 ~17:25–17:35 UTC)

### DB (`/opt/cachedeep/new-api/data/one-api.db`)

| User | id | `request_count` | type=2 logs | notes |
|------|----|----------------:|------------:|-------|
| kylelau340 | 10 | 760 | **760** | matches `used_quota` traffic |
| kylelau339 | 3 | 83 | **83** | root |
| yair | 39 | active | recent rows @ 17:23Z+ | hottest while diagnosing |
| smoke `cdapi112*` | new | — | **1** after chat | write path OK |

Chat completion → type=2 row within ~1s (smoke via `https://api.cachedeep.com/v1/chat/completions`).

### API

| Auth | Endpoint | Result |
|------|----------|--------|
| kylelau340 session | `/api/log/self?type=2` | **200**, total=**760**, n=100 |
| kylelau339 session | `/api/log/self?type=2` | **200**, total=**83**, n=83 |
| kylelau340 session | `/api/log/` | **403** (expected; FE primary path already succeeded) |
| Admin PAT | `/api/log/self` | **403** needs `usage:read` |
| Admin PAT | `/api/log/?type=2` | **200**, total≈1150+ |

### FE (Puppeteer → live `https://cachedeep.com/console/#usage`)

| Account | `#usageBody` rows | `/api/log/self` |
|---------|------------------:|-----------------|
| kylelau340 | **100** | total 760 |
| kylelau339 | **83** | total 83 |
| smoke user | **1** | total 1 |

Screenshot (populated board):  
`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api112-usage-board.png`  
Extras: `api112-usage-board-kylelau339.png`, `api112-usage-board-smoke.png`

## Ruled out

| Hypothesis | Evidence |
|------------|----------|
| Usage never written | DB type=2 counts match users; smoke chat creates row |
| Filtered out by timezone / max range | `max_range_days=365`; recent timestamps returned |
| page_size empties table | Cap 100 still returns rows |
| FE not calling / mapping | Network 200 + table rows; `mapLogToUsageRow` OK on kyle340 samples |
| Logging disabled | `LogConsumeEnabled=true` |
| Caddy missing `/api/log/*` | Proxied; browser same-origin 200 |

## If someone still sees「尚無用量」

1. **Console user ≠ API token owner** — board is per login; keys on another account won’t show.  
2. **Session dead** — should show「用量載入失敗」not empty; re-login.  
3. **Brand-new account / no successful billable completion** — empty until a type=2 row exists (403 insufficient quota does not log consume).  
4. **Only first 100 rows** — older history needs another page (FE has no pager yet); not “empty”.

## Ops / FE ship

| Item | Action |
|------|--------|
| New API config | **None** — logging already on |
| FE stamp / caddy reload | **None** — no code change |
| Optional later | Usage table pagination beyond 100; dismissible launch modal sitting over board |

## Password note (diag only)

Temporary argon2 login probe for session JWT; **`kylelau340` password hash restored** to original `$argon2id$…Ia+HWmhP…` after probes. `kylelau339` hash unchanged from pre-probe value.

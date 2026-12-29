---
cursor:
  subagentId: "bc-6cad1868-483c-5b76-9134-57e2265bc40f"
---

# API-62 Console usage metrics — diagnosis

## Verdict

**Empty UI ≠ missing DB logs.** For `kylelau339` (user id 3), New API SQLite has matching consume rows. The inconsistent「今日呼叫 26」with 0 spend / 0 latency /「尚無用量」comes from the FE fallback `todayCalls: todayCalls || self.request_count || 0` when usage rows are empty or the usage fetch failed.

## VPS evidence (2026-11-16 ~14:12 UTC)

| Source | Value |
|--------|-------|
| `users.request_count` | **35** |
| `users.used_quota` | **30389** (~0.61 Deep at ×10 display) |
| `logs` type=2 count | **35** (sum_quota **30389** — matches used_quota) |
| type=2 on 2026-11-16 | **27** rows |
| type=2 on 2026-11-15 | **8** rows |
| tokens `kl` used_quota | **30335** (main key) |

Timestamps are unix seconds; latest rows ~14:10 UTC same day.

## `/api/log/self` exercise

| Auth | Endpoint | Result |
|------|----------|--------|
| Admin PAT (`CD_NEWAPI_ADMIN_TOKEN`) | `GET /api/log/self?type=2` | **403** — needs `usage:read` |
| Admin PAT | `GET /api/log/?type=2` | **200**, total=**35** |
| Same-origin `cachedeep.com` + PAT | `/api/log/self` | **403** (same) |
| Session JWT (ephemeral smoke user) | `/api/log/self` | **200** (path works; empty until that user consumes) |

Console `fetchSelfUsageLogs` already tries `/api/log/self` then `/api/log/`. When both fail or return no items, charts/看板 stay empty — but KPIs still painted lifetime `request_count` as「今日呼叫」.

## Root cause (code)

`mapSelfToConsoleUser`:

```js
todayCalls: todayCalls || self.request_count || 0,
```

Lifetime `request_count` masquerades as today. Key card「已用」was hard-coded `dailyUsed: 0` and ignored token `used_quota`.

## Fix direction

1. `todayCalls` / today spend / latency — **only** from consume-log rows (no `request_count` fallback).
2. Expose `lifetimeRequests` separately for optional meta.
3. Key「已用」← `quotaToUsd(token.used_quota)` (Deep via `fmtMoney`).
4. Charts + 數據看板 remain the same `usage` array; keep「用量載入失敗」on fetch error.
5. Keys list meta column layout: horizontal chips + readable grid min-widths (screenshot squeeze).

## Ship

| Item | Detail |
|------|--------|
| Deploy | `frontend-next-20261116-145807` → `/opt/cachedeep/frontend-live` |
| Cache bust | `console-api.js` `?v=api62-01`; `console-app.js` / `console.css` / `console-payments.js` `?v=api62-02` |
| Also shipped | `console-payments.js` (`fetchPendingPurchases`; sibling import + stale live module otherwise blanked console) |

### Smoke (`kylelau339`, live)

| KPI | Value |
|-----|-------|
| 今日呼叫 | **37** (logs) |
| 累計呼叫 | **45** (`request_count`, separate) |
| 今日消耗 | **0.72 Deep** |
| 平均延遲 | **8333 ms** |
| 累計花費 | **0.73 Deep** |
| 數據看板 | **45** rows |
| 金鑰「已用」 | `kl` **0.72 Deep** (from `used_quota`) |
| Keys layout | top: identity · key · actions; below: full-width chips (1 row); `已用 0.72 Deep`; no action overflow |

Screenshots:

- `/cursor/stores/self/media/frontend/api62-overview.png`
- `/cursor/stores/self/media/frontend/api62-usage-board.png`
- `/cursor/stores/self/media/frontend/api62-keys-layout.png`

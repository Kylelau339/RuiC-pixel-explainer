---
cursor:
  subagentId: "bc-a8d0b65c-9cf7-5b12-8918-57e4dbef0d25"
---

# Overview 用量熱圖 — 累計 Token / 高峰日 check (2026-12-16)

## Verdict: expected scope — no undercount bug found

5,109,138,635 (≈ 51 億 / 5.1 B) is the real sum of New API `quota_data.token_used` for this account since its first usage day (11/17). It is **not** too low. If anything, tokens are *high* relative to spend, because of cache hits plus the 11/23–11/25 free-API window. 高峰日 11/23 · 816,485,938 is the first day of that free window (GroupRatio=0). Caveat: no live DB/API access from this run (no SSH key / host not trusted), so the account-level cross-check is by code + docs + arithmetic only.

Screenshot: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/overview-cumulative-tokens-question.png`

## Where it is computed (repo `internal/cachedeep-web/public/volt/`)

| Piece | Evidence |
|---|---|
| Fetch | `console-app.js:418-421` `fetchSelfQuotaData({defaultTime:"day"})` → `rollupQuotaDataByDay` → `dailyStats` |
| API | `console-api.js:1026-1053` `GET /api/data/self` (start = max(now−360d), end = now) |
| Rollup | `console-api.js:1069-1108` per row: `tokens += token_used`, `spend += quota/500000`, `calls += count`, `hitTokens += cache_read_tokens`; day key = **browser-local** date |
| Heatmap | `console-app.js:793-923` `aggregateContributionHeatmap`: `byDay.tokens += row.tokens`; 累計 = sum of in-range days (`:877-882`); peak = max day (`:880-886`) |
| Render | `console-app.js:1263-1267` → `formatTokenCount` (`toLocaleString`, plain integer, no K/M/B) |
| Window | `HEATMAP_MAX_WEEKS=53` / min 26 (`:752-754`); only past/today days counted |
| Fallback | If `dailyStats` empty → last **100** `/api/log/self` rows (`:808-818`) — would undercount badly, but screenshot clearly uses quota_data (weeks of colour) |

Field summed: `token_used` = **prompt + completion** (New API `RecordConsumeLog` → `LogQuotaData(..., prompt+completion)`; type=2 consume only). Per **logged-in user** (`/api/data/self`), all models (eco/flash merged), all token keys. Cache read is *included* in prompt for DeepSeek/OpenAI-shaped usage (console's own hit% = cache ÷ token_used is documented as <1pp low, `console-api.js:1059-1062`, API-238c), so cache is not dropped.

## Undercount checks

| Suspect | Result |
|---|---|
| Wrong field | No. `token_used`; `row.tokens` read at `console-app.js:801` |
| JS precision / overflow | No. 5.1e9 and per-row ints ≪ 2^53; Go/SQLite int64 |
| Timezone bucketing | Local-day buckets; shifts mass between adjacent days only, not the total |
| Date truncation | 360d / 53w window; account's first usage is 11/17, so nothing cut off (Jun–Oct grey = no usage, per API-238 proof) |
| Filtering eco/flash/users | None in FE; per-user only |
| Prior bug (≤100 log rows) | Fixed by API-238 (`cf19964`, merged); heatmap now uses quota_data full-day |
| Today partial | New API flushes quota_data cache every `DataExportInterval` (default ~5 min) → today can lag minutes; negligible vs 5.1B |
| DataExport enabled late | `DataExportEnabled=true` (API-112 note). First active cell 11/17 matches API-90 smoke (11/17 peak). Cheap check below if still doubting |

## Spend vs tokens sanity (CacheDeep pricing, `opcpay-sidecar/lib/pricing.js:28-46`)

- 1028.63 Deep × $0.10 = **$102.86** → blended **≈ $0.0201 / 1M tokens**.
- 5.109 B tokens / 28,367 calls = **≈ 180 k tokens/call** (agentic long-context coding — plausible).
- Sell price per 1M: peak miss $0.15 / hit $0.003 / out $0.60; off-peak half of that. Hard floor if *everything* were cache-hit: $7.7 (off-peak) – $15.3 (peak). All-miss ceiling: $383–766. **$102.9 sits inside; it is 7× *above* the all-hit floor, 4–7× below all-miss.**
- If tokens were truly ~10× larger (51 B), the minimum possible bill (all hit, peak) would be ≈ $153 > $102.9 — only possible with free periods. So the data does not suggest tokens are being under-reported; the spend/token ratio is already low.
- Reverse view: $102.86 at the peak miss price alone = only 686 M tokens; Kyle's 5.1 B is 7.4× that, explained by (a) high cache-hit share, (b) off-peak/weekend half price, (c) **free window 2026-11-23 00:00 → 11-25 23:59:59 HKT (`GroupRatio=0`, `docs/free-api-rpm-promo.md`)** — tokens count, spend 0, (d) any 命中免計 promo (CacheRatio=0).
- 11/23 peak 816 M = 16 % of lifetime tokens on one free-window day. That is why 高峰日 looks "big" and spend per token looks tiny.
- Recent paid rate cross-check: today 2004 calls / 118.27 Deep ($11.83) ≈ $5.9/1k calls → at ~180 k tok/call ≈ $0.033/M, same order as lifetime.

Note: the page's 命中率 57% (7-day, token-weighted) alone would imply >$0.03/M off-peak, so lifetime blended hit rate was clearly higher earlier / free days dilute — another reason not to read 5.1 B as "too small".

## Why Kyle may feel it is "too few" (unit / expectation)

1. Number is raw integer (5,109,138,635) — easy to read as ~5 億 and compare with provider dashboards that show gross cache-inclusive totals or fleet-wide totals. This is **one user**, not fleet.
2. 累計 Token is scoped to this account only (`/api/data/self`), not all users / root view.
3. Label says 「累計」 but is "sum over heatmap window (≤360 d)" — fine today, would silently truncate after a year.
4. Spend 1028 Deep looks large because free-window and cache-hit tokens are not on the spend side; it is the **spend** that looks low per token, not tokens low.

## Optional spot-check (needs browser, 30 s)

In console DevTools on the account:

```js
const s=JSON.parse(localStorage.getItem("cachedeep-console-v4")).liveUser;
const d=s.dailyStats;
({tokens:d.reduce((a,r)=>a+r.tokens,0),calls:d.reduce((a,r)=>a+r.calls,0),spendDeep:d.reduce((a,r)=>a+r.spend,0)*10,
 lifetimeRequests:s.lifetimeRequests,usedLifetimeDeep:s.usedLifetime*10})
```

Expect Σcalls ≈ 28,367 and Σspend ≈ 1028.63. A big gap means quota_data missing days (export gap/wipe), which would be a real undercount; equal means 5.1 B is complete. Server-side (read-only, uid for the account): `SELECT SUM(token_used),SUM(count),SUM(quota) FROM quota_data WHERE user_id=?;` vs `SELECT SUM(prompt_tokens+completion_tokens),COUNT(*) FROM logs WHERE user_id=? AND type=2;` on `/opt/cachedeep/new-api/data/one-api.db`.

## Fix?

No bug fix; no PR opened. Possible small polish (not done, needs Kyle's call): tooltip on 累計 Token / 高峰日 saying "此帳號 · 含快取讀取 · 含免費活動期", or add 'B/億' compact format beside the exact count.

Internal: this file only.

---
cursor:
  subagentId: "bc-1a3fb8a9-f4e9-5870-abe8-c0f20086d0c6"
---

# API-103 — Half official peak + off-peak · SHIPPED

Updated: 2026-11-18 (UTC)

## Goal

Sell at **0.5× official DeepSeek Flash** in **both** peak and off-peak (same schedule). Marketing: **官方一半 / half official** (not only「離峰一半」). Detailed dollars on **docs only**; landing keeps short lead + compact card.

## Before → after (list)

| | Official peak | Official off | Ours peak (new) | Ours off (was always-on) |
|--|-------------:|-------------:|----------------:|-------------------------:|
| miss | $0.30 | $0.15 | **$0.15** | $0.075 |
| hit | $0.006 | $0.003 | **$0.003** | $0.0015 |
| out | $1.20 | $0.60 | **$0.60** | $0.30 |
| `group_ratio` | — | — | **0.5** | **0.25** |

Billing base unchanged: `model_ratio=0.15`, `completion_ratio=4`, sell via `group_ratio` only.

## Live

| Item | Value |
|------|-------|
| FE stamp | **`frontend-next-20261118-043357-api103price`** |
| Marker | `cachedeep-web next-export … api103-price` |
| Sidecar | rebuilt + `startPricingWindowSync` (30s) |
| SSOT | `/opt/cachedeep/config/pricing.json` · etag **`pricing-v3-half-official`** |
| Smoke now (UTC ~04:35 Wed) | **`active_window=off_peak`** (gap 04:00–06:00) · GroupRatio **default/standard=0.25**, promo **0.225** |
| CacheHitFree promo | still on (`CacheRatio=0`); list hit dollars still show half-official |
| OG | `https://cachedeep.com/og.jpg?v=api103` · 1200×630 · line「官方一半價 · 命中免費」 |
| CF purge | zone `ed36135…` files + `volt/` prefixes |

## Copy locks (prefs)

- Hero / pricing lead: short「官方一半價。快取命中價格再低。」— no long dollar lists in headlines
- Docs: 4-column table (ours peak / ours off-peak / official peak / official off-peak) + schedule note
- OG/Twitter meta description: 官方一半價 (not 離峰一半)

## CN holidays

`internal/opcpay-sidecar/lib/cn-holidays.js` — **2026** State Council notice only; weekends + holiday ranges = off-peak all day; 调休 makeup workdays treat as weekdays for peak windows.

## Coordination

FE cutover for API-103 is **done**. Sibling **API-104** scrub (`bc-a8df1dea-…`) may rebase onto this stamp; this worker will **not** race another full FE push. Further FE needs → rebase from whatever is live after API-104.

## Media (absolute)

OG:
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/og-card-art.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/og.jpg`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/og-api103.jpg`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/og-live-fetched.jpg`

Pricing (Playwright headless; computerUse WebGL blocked):
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/pricing/landing-ours-active-zh.png` — 我們的價 · active off-peak $0.075 / hit free promo / chip「官方一半」
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/pricing/landing-peak-compare-zh.png` — 官方高峰 $0.30 / $0.006 / $1.20
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/pricing/docs-full-table-zh.png` — 4-col ours peak/off + official peak/off

## Smoke

```bash
curl -sS https://cachedeep.com/api/public/pricing | jq '{etag,active_window,ratio:.standard.group_ratio,peak:.standard.peak,off:.standard.off_peak,headline:.headline}'
curl -sSI https://cachedeep.com/og.jpg | grep -i content-length   # expect 73353
```

No GitHub PR (store → VPS only). X may cache old grey/OG card until re-crawl.

---
cursor:
  subagentId: "bc-3548320b-5d9a-52f5-810f-9c5cd29fac91"
---

# Deep credit unit — ship notes

## Locked rate (Kyle)

| Constant | Value |
| --- | --- |
| `USD_PER_DEEP` | **0.1** (1 Deep = $0.1) |
| Display | Deep = USD / 0.1 (**×10**) |
| `CNY_PER_DEEP` | **0.67** |
| Console | Deep only (no USD) |
| Ledger | New API USD unchanged |

## Files

| Path | Change |
| --- | --- |
| `/cursor/stores/self/internal/frontend-template/volt/currency.js` | `USD_PER_DEEP`, `CNY_PER_DEEP`, `usdToDeep`, `deepToUsd`, `formatDeep` (USD→Deep) |
| `/cursor/stores/self/preferences.md` | Deep credit preference @ 0.1 / 0.67 |
| `/cursor/stores/self/docs/deep-credit.md` | Spec note |
| `/cursor/stores/self/internal/frontend-template/volt/console-app.js` | `fmtMoney` → `formatDeep`; form Deep↔USD; chart ticks ×10; cache-bust import |
| `/cursor/stores/self/internal/frontend-template/console.html` | Deep labels; defaults 500/50 Deep; `?v=deep-01` |
| `/cursor/stores/self/internal/frontend-template/volt/dictionaries.js` | `pricing.wallet`, `docs.deep.*` @ new rate (en/zh-Hant/zh-Hans) |
| `/cursor/stores/self/internal/frontend-template/docs.html` | `#deep` section + CNY example |
| `/cursor/stores/self/internal/frontend-template/volt/overlay.js` | `pricing.wallet` footnote inject |

## Deploy

- Host: `root@83.229.125.201:/opt/cachedeep/frontend`
- Cloudflare purge: `currency.js`, `console-app.js`, `dictionaries.js`, `overlay.js`, `console.html`, `docs.html`
- Live `currency.js` verified: `USD_PER_DEEP = 0.1`, `CNY_PER_DEEP = 0.67` (`cf-cache-status: MISS` after purge)
- Sanity: `$12.40` → `124.00 Deep`; `$5` → `50 Deep`; `50 Deep` → ¥33.5

## Screenshots

| Path | Proof |
| --- | --- |
| `/cursor/stores/self/media/frontend/deep-credit-balance.png` | Balance **124.00 Deep** ($12.40×10), today **14.20 Deep**, lifetime **476.00 Deep** |
| `/cursor/stores/self/media/frontend/deep-credit-keys.png` | Form defaults **500** / **50 Deep**; list `額度 500.00 Deep` / `日限 50.00 Deep` · 已用 `42.00 Deep`; no USD |

## Verify

- `hasDollar` / `hasUSD` on keys panel: false
- Live `currency.js` after CF purge: `USD_PER_DEEP=0.1`, `CNY_PER_DEEP=0.67`

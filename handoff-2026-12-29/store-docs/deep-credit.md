# Deep credit unit

Product wallet unit for CacheDeep console and top-ups.

## Rules (locked)

| Rule | Value |
| --- | --- |
| Ledger | New API balance stays **USD** under the hood |
| Display | **1 Deep = 0.1 USD** → Deep = USD / 0.1 (×10); console/UI shows Deep only |
| CNY reference | **`CNY_PER_DEEP = 0.67`** (0.67 CNY = 1 Deep), fixed; Kyle reviews monthly — no live FX |
| Public pricing | List prices on marketing cards stay **USD** |
| Docs | May show USD and optional CNY via Deep (e.g. 50 Deep ≈ ¥33.5) |

## Code

- Helpers: `internal/frontend-template/volt/currency.js` — `USD_PER_DEEP`, `CNY_PER_DEEP`, `usdToDeep`, `deepToUsd`, `formatDeep`, `deepToCny`, `formatDeepWithCny`
- Preference note: `preferences.md` → Deep credit unit
- Console: `volt/console-app.js`, `console.html` (balance, quotas, charts, toasts)
- Docs tab: `docs.html#deep` + `dictionaries.js` (`docs.deep.*`)
- Pricing footnote: `pricing.wallet` (wallet = Deep; cards keep USD)

## Out of scope

- Changing New API `model_ratio` / billing math
- Live FX feeds
- Payment gateway CNY settlement

---
cursor:
  subagentId: "bc-6b8c3e27-304e-5f1e-b269-fdc711529988"
---

# API-57 Landing speed marketing — ship

Deploy stamp: `frontend-next-20261116-133310` → `/opt/cachedeep/frontend-live`  
Live: https://cachedeep.com/

## Done

1. **Copy** — stripped「高峰」from locked price claims (hero / pricing lead / mid.beat1 / faq / docs / pricing-feed / pricing.json / console-auth promo / admin note). Kept comparison labels「官方高峰」.
2. **Section** — one-job `.cd-speed`「快速響應」after mid, before pricing; CTA `/status.html` (ported → `/status/`); optional live RTT from `GET /api/pay/health` (only when `ok:true`).
3. **Build/deploy** — port from `internal/frontend-template/` → Next export build in `/tmp/cd-fe` (store FUSE blocks `npm rename`) → `deploy-vps.sh`.

## Live smoke

| Check | Result |
|-------|--------|
| Hero lead | `約官方 0.5×，快取命中打骨折。長時間任務更省錢。` |
| Pricing lead | `約官方一半。快取命中價格再低。` |
| Speed | title `快速響應` · CTA `查看服務狀態` · RTT shown |
| Status | https://cachedeep.com/status/ 200 |
| Health | `/api/pay/health` `ok:true` |

## Screenshots

- `/cursor/stores/self/media/frontend/api57-hero-zh.png`
- `/cursor/stores/self/media/frontend/api57-speed-zh.png`
- `/cursor/stores/self/media/frontend/api57-pricing-zh.png`
- `/cursor/stores/self/media/frontend/api57-status.png`

## Primary edits (template → ported)

- `internal/frontend-template/volt/dictionaries.js`
- `internal/frontend-template/volt/overlay.js` + `overlay.css`
- `internal/frontend-template/volt/pricing-feed.js` + `pricing.json`
- `internal/frontend-template/volt/console-auth.js`
- `internal/frontend-template/admin.html` + `docs.html` + `index.html`
- Docs touched: `docs/frontend-status.md`, `docs/admin-dashboard-plan.md`, `docs/admin-openapi.yaml`, `docs/hero-copy-options.md`
- Ported mirror: `internal/cachedeep-web/public/volt/*`

## Notes

- Did **not** edit `docs/landing-speed-marketing-plan.md` or `/opt/cursor/artifacts/plans/`.
- Sibling note `internal/api57-deployment-check.md` used wrong localStorage key (`cd-lang`); live key is `cachedeep-lang`. zh-Hant screenshots above were taken with that key.
- No secrets pasted; SSH via store key `internal/ssh/cachedeep-vps`.

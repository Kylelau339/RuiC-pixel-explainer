---
cursor:
  subagentId: "bc-91c42e91-a53d-5895-a745-fd0c5cd1f8da"
---

# Formal Chinese (書面語) sweep

Replaced colloquial `唔` → `不` in cache-hit free / announce / admin / console / docs strings. Live announce was already formal; store + VPS frontend defaults aligned.

## Left alone (preferences lock)

- Hero lead still uses locked colloquial「打骨折」in `volt/dictionaries.js` (zh-Hant + zh-Hans).

## Files changed (store)

| Path | Change |
|------|--------|
| `/cursor/stores/self/internal/frontend-template/volt/site-announce.js` | `命中完全唔計費` / `完全唔計費` → `…不計費` |
| `/cursor/stores/self/internal/frontend-template/volt/dictionaries.js` | docs.cache.hook promo name (en/zh-Hant/zh-Hans) |
| `/cursor/stores/self/internal/frontend-template/volt/admin.js` | promo label defaults |
| `/cursor/stores/self/internal/frontend-template/volt/console-app.js` | chip title `命中不計費` |
| `/cursor/stores/self/internal/frontend-template/volt/pricing.json` | badge/name |
| `/cursor/stores/self/internal/frontend-template/admin.html` | toggle + note + input default |
| `/cursor/stores/self/internal/frontend-template/docs.html` | cache hook copy |
| `/cursor/stores/self/internal/config/site.json` | `text_zh` + `label` formal mirror |
| `/cursor/stores/self/internal/opcpay-sidecar/lib/site-config.js` | default promo label |
| `/cursor/stores/self/docs/announce-promo.md` | examples |
| `/cursor/stores/self/preferences.md` | Admin label wording |

## VPS deploy (`root@83.229.125.201`)

Copied to `/opt/cachedeep/frontend/`:

- `volt/site-announce.js`, `volt/dictionaries.js`, `volt/admin.js`, `volt/console-app.js`, `volt/pricing.json`
- `admin.html`, `docs.html`

Also synced:

- `/opt/cachedeep/config/site.json` (already formal live; store mirror match)
- `/opt/cachedeep/opcpay-sidecar/lib/site-config.js`

Post-deploy: no `唔計費` under `/opt/cachedeep/frontend`; hero `打骨折` still present by design.

## Formal copy (canonical)

- Announce:「開幕優惠：快取命中輸入期間完全不計費；未命中與輸出照常。」
- Badge:「命中完全不計費」

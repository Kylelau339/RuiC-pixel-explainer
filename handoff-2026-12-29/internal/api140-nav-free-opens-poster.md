---
cursor:
  subagentId: "bc-aec091d8-ff41-5b57-ac94-7b0b115afa14"
---

# API-140 — nav「現在免費」opens free-days poster

**Status:** live · stamp `api140-nav-free-poster`  
**Deploy:** overlay-only onto `/opt/cachedeep/frontend-live` (`index.html` + `volt/free-days-popup.js`)

## Change
- `.nav-free` / `#navFreeBadge` click → `preventDefault` → `window.__cdFreeDaysPopup.show()` (or `cd:open-free-days-poster` / pending flag if ctl not ready yet). No navigation.
- `free-days-popup.js`: while `promo.freeApi.active`, always mount + expose reopen API even after same-day dismiss; auto-show still respects dismiss.
- Auto-hide after promo window unchanged (nav countdown gate).

## Proof
`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api140-nav-free-opens-poster.png`

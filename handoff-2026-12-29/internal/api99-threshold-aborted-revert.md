---
cursor:
  subagentId: "bc-f1d90b1b-20e1-5520-8ba1-e59c391a14bc"
---

# API-99 — threshold aborted; full 命中免費 restored

Updated: 2026-11-17 (UTC)

## Verdict

Kyle aborted the **> 0.005 Deep** free-hit rule. Live promo is again **full 快取命中免費** via New API `CacheRatio=0`.

## Live confirm

| Check | Result |
|-------|--------|
| `promo.cacheHitFree` | **true** · label「命中完全不計費」 |
| `billing_hook.promo_cache_ratio` | **0** |
| New API `CacheRatio[deepseek-v4.1-flash]` | **0** (eco **0**) |
| Sidecar health `promo_hit` | **absent** (threshold job removed) |
| FE stamp | `frontend-next-20261117-162127-api99r2` |
| FE copy | `site-announce.js?v=api99-revert-01` defaults「命中完全不計費」/ Cache hits free |
| Real hit log | id **484**: `cache_tokens=1152`, `cache_ratio=0`, `hitQuota=0`, `quota=5` (hit free) |

## What reverted

- Sidecar `syncNewApiCacheRatio(true)` → `CacheRatio=0` again
- Removed `lib/promo-hit-billing.js` + health/admin hooks + boot
- FE/admin/docs/announce copy back to「命中完全不計費」
- Prefs + `docs/announce-promo.md` updated for abort

## Screenshots (restored state)

Dir: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/api99/`

| File | Shows |
|------|--------|
| `homepage-announce.png` | Cache hits free / full free banner |
| `docs-cache-hook.png` | Docs promo — no 0.005 |
| `console-promo.png` | Console auth promo bands |
| `status-health.png` | Status OK + free banner |
| `site-config-json.png` | `命中完全不計費`, `promo_cache_ratio:0`, no threshold fields |

## Related

- Docs: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/announce-promo.md`
- Prefs: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md`

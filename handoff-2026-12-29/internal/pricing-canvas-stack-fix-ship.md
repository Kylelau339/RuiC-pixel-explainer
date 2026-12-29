---
cursor:
  subagentId: "bc-f0f4736d-aba6-536b-975c-7a0e342183e7"
---

# Pricing canvas stack fix — ship

## Fix
- **Painter** (`internal/frontend-template/_astro/paper.BdJHLWxu.js`): amount→period left stack; amount `64`, period `20`; reserved baselines (`amount` 56px above period, period 36px above note). Removed right-aligned `d+363` overlay and font-164 baseline collision.
- **Refresh:** `syncPlans()` + `renderCards(true)` on force; `MutationObserver` on `data-pricing-plans`; `section.__cdPaper` / `window.__cdPaper`.
- **overlay.js:** `refreshPricingPaper()` after plan stamp + toggle bump delays.
- **overlay.css:** column stack kept as **no-GL fallback only** (comment updated; no new DOM font poke).

## Proof (zh, both plans)
| Shot | Path | Pixel gap amount→period |
| --- | --- | --- |
| peak $0.30 | `/cursor/stores/self/media/frontend/pricing-canvas-fix-peak-zh.png` | **26px** clear |
| ours $0.15 | `/cursor/stores/self/media/frontend/pricing-canvas-fix-ours-zh.png` | **26px** clear |

Both: left-aligned stack; amount does **not** intersect `/ 1M 輸入`. `is-gl` + `__cdPaper` true locally.

## Vercel (volt-api)
| Field | Value |
| --- | --- |
| dpl | `dpl_APZaFs7dkVhrveh6z7gMSagCNw1Z` |
| prod | https://volt-api-tan.vercel.app |
| unique | https://volt-5sgk5fjl8-minecarftbasketball-4122.vercel.app |
| paper.js | `m=64` + `syncPlans`, no `d+363` |

Deploy detail (other agent): `internal/cachedeep-stack-paper-prod-deploy.md`.

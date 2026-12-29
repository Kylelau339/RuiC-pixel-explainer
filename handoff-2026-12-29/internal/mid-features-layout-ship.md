---
cursor:
  subagentId: "bc-e1288ebc-757b-51ef-9dd4-1ff93312f6aa"
---

# Mid features layout polish — ship

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Problem

Landing mid band felt unlike hero/pricing: 01 + 02 in a 2-col grid, then「快速響應」as a separate left-only section → L-shape void and uneven type scale.

## Change

Unified **01 / 02 / 03** into one `.cd-mid` composition:

- `.cd-mid_grid` → 3 equal columns (stacks under 900px) with hairline frame + column rules
- Shared title/body scale; CTAs pin with `margin-top: auto`
- `ensureSpeedSection` appends speed as `article.cd-mid_beat.cd-speed` (kicker **03**); keeps RTT probe + Status CTA
- Copy intent unchanged (formal zh); no new cards / no purple AI look
- Cache-bust `?v=mid-layout-01` on `overlay.css` / `overlay.js` / `pricing-boot.js`

## Source

| Path | Edit |
|------|------|
| `internal/frontend-template/volt/overlay.css` | 3-col mid band layout |
| `internal/frontend-template/volt/overlay.js` | Speed as mid beat 03 |
| `internal/frontend-template/{index,console,docs,privacy,status,admin}.html` | Cache-bust `mid-layout-01` |
| `internal/cachedeep-web/public/volt/{overlay.css,overlay.js}` | Synced from template |

Did **not** reintroduce API-78 wallet note (`pricing.wallet` / `ensurePricingWalletNote` stay removed).

## Deploy

| Item | Value |
|------|-------|
| Stamp | **`frontend-next-20261117-015713-midlayout`** |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Prior live | `frontend-next-20261117-015426-api78` (wallet note removal) |
| Method | Full Next `out/` via `scripts/deploy-vps.sh` (27 `volt/` files — not partial) |
| Site | https://cachedeep.com/ |

## Smoke

| Check | Result |
|-------|--------|
| HTML | `overlay.css?v=mid-layout-01` + `overlay.js?v=mid-layout-01` |
| Assets | `text/javascript` for overlay.js; missing `.js` → **404** |
| Layout | 3-col 01/02/03 with「快速響應」+ Status CTA + live RTT |
| API-78 | no `pricing.wallet` / no `ensurePricingWalletNote` |
| volt count | **27** |

## Screenshots

- `/cursor/stores/self/media/frontend/landing-features-layout-before.png` (given)
- `/cursor/stores/self/media/frontend/landing-features-layout-after-desktop.png`
- `/cursor/stores/self/media/frontend/landing-features-layout-after-with-pricing.png`
- `/cursor/stores/self/media/frontend/landing-features-layout-after-mobile.png`

## Notes

- No GitHub PR: CacheDeep FE ships from Project store → VPS (same as API-77/78); no CacheDeep app repo on the connected GitHub account.
- No secrets pasted.

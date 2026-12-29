---
cursor:
  subagentId: "bc-313f5d50-aa2d-5b9c-9370-d0a4a1341055"
---

# Redeem code (兌換碼) discoverability

Updated: 2026-11-17 (UTC) · **SHIPPED** (aligned row)

## Problem
Credits「兌換碼」was buried in a collapsed `<details>`「有兌換碼？」— easy to miss under Deep packs. After making it visible, **兌換** sat higher than the input (label inside flex row + `.cd-console .volt-actions { align-items: center }` centered against label+input).

## Change
- Always-visible section on **控制台 → 餘額**: `h3`「兌換碼」+「輸入兌換碼即可加值 Deep。」+ `#redeemForm`
- Pack-first kept (after packs / pay, before 訂單紀錄)
- **Row alignment:** label above; `.cd-paywall_redeem-row` is input + button only with `align-items: center`; both **height 44px**
- No API / redeem logic change

## Ship

| Item | Value |
|------|-------|
| Stamp | **`frontend-next-20261117-080338-api86f`** |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Method | Full Next `out/` via `deploy-vps.sh` (**27** `volt/`) |
| Cache-bust | `?v=api86-06` |
| Prior | `…-075849-api86e` (visible but misaligned) |

## Verify
- Live: `.cd-paywall_redeem-row`; input/button `getBoundingClientRect` **deltaTop/deltaBottom = 0**
- No `details.cd-paywall_redeem`

## Screenshots
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/credits-redeem-aligned.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/credits-redeem-visible.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/credits-redeem-visible-closeup.png`

## Files
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js` (cache-bust only)
- Ported to `internal/cachedeep-web/public/volt/*`

No secrets. Store + VPS only.

---
cursor:
  subagentId: "bc-003faf8c-8c77-54e5-ada9-64f623d6b45d"
---

# API-78 — Remove Deep wallet note on pricing

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Change

Deleted pricing-card caption「錢包額度以 Deep 計（1 Deep = $0.1）。控制台只顯示 Deep。」(and EN / zh-Hans equivalents). Console Deep unit unchanged (`currency.js`, docs.deep, Admin finance note).

## Source

| Path | Edit |
|------|------|
| `internal/frontend-template/volt/dictionaries.js` | Removed `pricing.wallet` keys (en / zh-Hant / zh-Hans) |
| `internal/frontend-template/volt/overlay.js` | Removed `ensurePricingWalletNote` call + function |
| `internal/frontend-template/{index,console,docs,privacy,status}.html` | Cache-bust `/volt/overlay.js` (+ landing boot) → `?v=api78-01` |
| `internal/cachedeep-web/public/volt/{dictionaries,overlay}.js` | Synced from template |

## Deploy

| Item | Value |
|------|-------|
| Stamp | **`frontend-next-20261117-015426-api78`** |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Method | Full Next `out/` via `scripts/deploy-vps.sh` (not console-only volt/) |
| Cache-bust | HTML `?v=api78-01` + Cloudflare purge (homepage + `/volt/*` urls) |
| Site | https://cachedeep.com/ |

## Smoke

| Check | Result |
|-------|--------|
| Origin + CF `dictionaries.js` | no `pricing.wallet` / no「錢包額度以 Deep」 |
| Origin + CF `overlay.js?v=api78-01` | no `ensurePricingWalletNote` / no `.pricing_wallet` inject |
| Live HTML | `overlay.js?v=api78-01` |
| volt file count on stamp | 27 (full tree) |

## Screenshots

- Before (Kyle): `/cursor/stores/self/media/frontend/pricing-deep-note-delete.png`
- After (zh-Hant): `/cursor/stores/self/media/frontend/pricing-no-deep-note.png`

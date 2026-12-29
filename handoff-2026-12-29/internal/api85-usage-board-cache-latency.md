---
cursor:
  subagentId: "bc-257962bb-d560-5f9a-b0ac-ef9d0b1d463e"
---

# API-85 Usage board — 快取命中價 + 延遲

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Bugs

1. **快取命中價** green chip showed strikethrough **list rate** `$0.003/1M` → `0.030 Deep` on every hit row (not this order’s hit cost).
2. **延遲** rendered raw ms (`4000`–`26000 ms`); KPI「平均延遲」same.

## Formula (hit cost)

| Field | Formula |
|-------|---------|
| List / would-be (USD) | `listHitCost = cache_tokens / 1e6 × 0.003` (`CACHE_HIT_USD_PER_1M`) |
| Display Deep | `Deep = USD / 0.1` (×10) via `formatDeep` |
| Billed hit (when not free) | `quotaToUsd(round(cache_tokens × cache_ratio × model_ratio × group_ratio))`; if `cache_ratio===0` → `0`; if ratios missing → fall back to `listHitCost` |
| Promo / free chip | `<s>{listHitCost as Deep}</s> 免計 / 0 Deep` (per-order would-be, never the rate badge) |
| Miss | `未命中` |

Example (live): `cache_tokens≈132864` → list USD `0.0003986` → **0.0040 Deep** (not 0.030).

## Latency

- Internal still `latencyMs` (New API `use_time` seconds → ms).
- Display: `formatLatency(ms)` → `<10` → `X.X 秒`; else integer `N 秒`.
- KPI 平均延遲 uses the same helper.

## Ship

| Item | Value |
|------|-------|
| Stamp | `frontend-next-20261117-061200-api85b` |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Method | Full Next `out/` via `deploy-vps.sh` (27 `volt/` files — not partial) |
| Cache-bust | `?v=api85-02` on `console-app.js` / `console-api.js` / `console.css` |
| CF purge | Not available (no CF API secret on VPS); query bust sufficient (`max-age=300`) |

## Smoke (kylelau339, live)

| Check | Result |
|-------|--------|
| Chip HTML | `<s>0.0040 Deep</s> 免計 / 0 Deep` (varies 0.0037–0.0040 by row) |
| Latency col | `4.0 秒` … `12 秒` |
| KPI | `9.5 秒` |
| Script | `console-app.js?v=api85-02` |

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-board-cache-latency-table.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-board-cache-latency-closeup.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-board-cache-latency-overview.png`

## Files

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-api.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- Ported to `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/*`

No secrets in this report. Store + VPS only (no GitHub PR on this run).

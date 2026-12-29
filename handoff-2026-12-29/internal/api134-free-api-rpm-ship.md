---
cursor:
  subagentId: "bc-65391b92-2987-575d-9aca-d048509457d0"
---

# API-134 — Timed free API + 80 RPM (ship)

**Status:** live on VPS 2026-11-23 UTC  
**Window:** 2026-11-23 00:00 → 2026-11-25 23:59:59 Asia/Hong_Kong  
**RPM:** **80**/min per Bearer fingerprint (free window only)

## What shipped

| Layer | Change |
|-------|--------|
| Config | `/opt/cachedeep/config/free-api-promo.json` (store: `internal/config/free-api-promo.json`) |
| Free cost | Sidecar forces New API **`GroupRatio` default/standard/promo → 0** while window active; ≤30s ticker re-asserts / restores |
| RPM | `routing-proxy` hard clamp on chat completions → **429** + 書面語/EN message |
| Public flag | `GET /api/site-config` → `promo.freeApi.{active,rpm_limit,starts_at,ends_at,timezone}` |
| Docs | `docs/free-api-rpm-promo.md` |

**Out of scope (Kyle):** homepage login popup ad + three-language copy.

## How free is enforced

Not FE messaging. `syncNewApiGroupRatio` consults `resolveFreeApiPromo()`; when `active`, writes `GroupRatio=0` (quota ∝ group_ratio → **zero customer Deep/wallet burn** for miss/hit/output). Peak/off-peak sell ratios restore automatically after `ends_at` (or `enabled:false` / `force_inactive:true`).

## Live proof

See `media/api134/smoke-summary.txt`.

1. **Inside window cost = 0** — chat 200; token/user quota unchanged; `logs.quota=0`.
2. **RPM >80** — parallel burst returned **429** `free_api_rpm_limit` with readable message.
3. **After window** (`CD_FREE_API_NOW=2026-11-26T00:00:01+08:00`) — `GroupRatio` back to **0.25 / 0.225**; no free RPM clamp; restored live to `GroupRatio=0` + `active:true`.

## Disable early

Edit live JSON: `"enabled": false` or `"force_inactive": true`. Within ≤30s sidecar restores sell ratios; proxy stops clamping.

## Kyle must do

1. Wire homepage login popup to `promo.freeApi` (active + window + rpm_limit) — **not done here**.
2. Three-language ad copy — **not done here**.
3. Nothing required for backend billing/RPM — already live through 2026-11-25 23:59:59 HKT.

# Announcement bar + cache-hit free promo

Updated: 2026-11-17 (UTC) · **full 命中免費 restored** (API-99 threshold aborted)

## Live config

| Item | Path |
|------|------|
| JSON | `/opt/cachedeep/config/site.json` (store mirror: `internal/config/site.json`) |
| Public GET | `https://cachedeep.com/api/site-config` |
| Admin PUT | same URL · `Authorization: Bearer <CD_SITE_ADMIN_TOKEN>` or `X-CD-Admin-Token` |
| Billing override | `/opt/cachedeep/config/billing-override.json` |

Shape:

```json
{
  "announcement": {
    "enabled": true,
    "text_en": "...",
    "text_zh": "...",
    "link": "/docs/#cache",
    "severity": "info"
  },
  "promo": {
    "cacheHitFree": true,
    "label": "命中完全不計費",
    "label_en": "Cache hits free"
  }
}
```

Frontend polls/reads this JSON — **no reboot** for announcement or promo copy.

## UI

- Landing + console + docs: Saans/lime bar under nav (`volt/site-announce.js`). Hidden when `enabled=false`; optional session dismiss. When `cacheHitFree` is on, the bar uses the louder `is-loud` sizing.
- Console auth + app: large lime **promo band** (`[data-cd-promo-band]`) with badge + formal Chinese line from site-config (EN only when `lang=en`).
- Admin → **公告／優惠**: edit announcement + toggle「命中完全不計費」; saves live via PUT.
- Pricing/docs show promo copy when `cacheHitFree` is on (`data-cd-promo-hitfree`).

## Exact billing hook (New API)

New API charges cache-hit **input** as:

`quota ∝ model_ratio × cache_ratio × group_ratio`  
(miss uses `model_ratio` only; output uses `completion_ratio` — **unchanged** by this promo.)

| Flag | Option key | Model | Value |
|------|------------|-------|-------|
| `cacheHitFree: true` | `CacheRatio` | `deepseek-v4.1-flash` (+ eco) | `0` |
| `cacheHitFree: false` | `CacheRatio` | `deepseek-v4.1-flash` (+ eco) | `0.02` (locked default) |

**Sidecar path:** PUT `/api/site-config` with `promo.cacheHitFree` → writes `site.json` + `billing-override.json`, then (when `CD_NEWAPI_ADMIN_TOKEN` is set) PUTs New API `/api/option/` `{ key: "CacheRatio", value: "…flash:0…" }`.

## Status page

`https://cachedeep.com/status.html` — branded health UI. **立即檢查** fetches `https://cachedeep.com/api/pay/health` (and gateway + site-config). Opening the page alone is **not** treated as OK.

## Related

- Docs rewrite: real `https://api.cachedeep.com/v1`, Deep credits, OPCPay — `docs.html`
- Preferences note: see `preferences.md` (announcement + cacheHitFree)
- Invite free card (separate): `docs/free-card-billing.md`

## Abort note (API-99)

The short-lived **> 0.005 Deep** threshold rebate was **reverted**. Launch promo is again full 快取命中免費 via `CacheRatio=0`.

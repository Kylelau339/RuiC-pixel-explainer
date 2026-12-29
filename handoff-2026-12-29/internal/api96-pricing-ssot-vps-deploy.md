---
cursor:
  subagentId: "bc-42b71e50-8139-5333-a905-8be65f74d7c7"
---

# API-96 — Pricing SSOT live VPS deploy

Updated: 2026-11-17 (UTC) · **SHIPPED** · Parent plan: API-94

## Stamp

| Layer | Value |
|-------|-------|
| FE live | **`frontend-next-20261117-112013-api93b`** (kept; already had Admin Ops `pricingForm` + `?v=api94-pricing-01` + `pricing-feed` → `/api/public/pricing`) |
| Sidecar | `cachedeep-opcpay` rebuilt **2026-11-17T14:14:52Z** · healthy · `lib/pricing.js` + `CD_PRICING_PATH` |
| Caddy | `/api/public*` + `/api/pricing*` already live (unchanged this turn) |
| Seed | `/opt/cachedeep/config/pricing.json` ← store `internal/config/pricing.json` |

## Sync

`docker exec cachedeep-opcpay node scripts/apply-pricing.mjs --standard-ratio 0.25 --promo-ratio 0.225 --sync`

| Knob | Result |
|------|--------|
| `billing_sync.ok` | **true** |
| GroupRatio desired | `default`/`standard` **0.25**, `promo` **0.225** |
| New API live option | same (+ `svip`/`vip` 1 preserved) |
| List dollars | miss **0.075** / hit **0.0015** / out **0.3** |

## Smoke

| Check | Result |
|-------|--------|
| `GET https://cachedeep.com/api/public/pricing` | **200** · `Cache-Control: no-store` · etag `pricing-v2-half-offpeak` |
| `GET /api/pricing` | **200** alias |
| `PUT /api/pricing` unauth | **401** `missing_session` |
| `PUT /api/pricing` site-admin + `force_billing_sync` | **200** · `ok` + `billing_sync.ok` |
| `POST /api/pricing/sync` | **200** · sync true |
| Secrets | none printed |

## Notes

- No full FE rebuild (api93b already carried Admin form from prior port).
- Store compose now sets `CD_PRICING_PATH=/opt/cachedeep/config/pricing.json`.
- Cross-link: [`api94-pricing-architecture-ship.md`](./api94-pricing-architecture-ship.md) · plan [`docs/pricing-change-architecture.md`](../docs/pricing-change-architecture.md)

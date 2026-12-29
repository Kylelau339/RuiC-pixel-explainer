---
cursor:
  subagentId: "bc-bc7c3d5a-8045-5df7-853b-f2a66faf1639"
---

# API-94 — Fast pricing change architecture (plan + MVP)

## Delivered

1. **Plan:** `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/pricing-change-architecture.md`
2. **MVP SSOT** (store + **live on VPS** via API-96):
   - `internal/config/pricing.json` — seed matching locked 0.5× off-peak list
   - `internal/opcpay-sidecar/lib/pricing.js` — read/write/normalize + `syncNewApiGroupRatio`
   - Routes: `GET /api/public/pricing`, `GET|PUT /api/pricing`, `POST /api/pricing/sync`
   - `scripts/apply-pricing.mjs` (`npm run apply-pricing`)
   - Caddy handles for `/api/public*` + `/api/pricing*`
   - Admin Ops form → PUT + GroupRatio sync
   - `pricing-feed` prefers `/api/public/pricing` before static JSON
   - Ported template → `cachedeep-web` generated admin

## API-93

Tracker still marked in-progress for worker `bc-84ff9e97…` (transcript not accessible). Store already has half-off-peak numbers in prefs + `volt/pricing.json` (`0.075 / 0.0015 / 0.30`, `group_ratio=0.25`). MVP seeds from those values; no fake cache-token UI invented.

## Live VPS deploy (API-96) — **done** 2026-11-17 UTC

| Layer | Stamp / note |
|-------|----------------|
| FE | **`frontend-next-20261117-112013-api93b`** kept (Admin Ops `pricingForm` + feed already present; no rebuild) |
| Sidecar | rebuilt healthy · seed `/opt/cachedeep/config/pricing.json` · `CD_PRICING_PATH` |
| Caddy | `/api/public*` + `/api/pricing*` (already wired) |
| Sync | GroupRatio **0.25 / promo 0.225** · `billing_sync.ok` |
| Public | `GET /api/public/pricing` → 200 · no-store · miss 0.075 / hit 0.0015 / out 0.3 |
| Admin | unauth PUT 401 · authed PUT + POST `/api/pricing/sync` 200 |

Proof detail: [`api96-pricing-ssot-vps-deploy.md`](./api96-pricing-ssot-vps-deploy.md)

## Smoke (local + live)

- `lib/pricing.js` derive: ratio `0.25` → miss `0.075` / hit `0.0015` / out `0.3`
- `apply-pricing.mjs --dry-run` prints expected payload
- Live: public JSON + Admin edit path + GroupRatio match (see API-96 note)

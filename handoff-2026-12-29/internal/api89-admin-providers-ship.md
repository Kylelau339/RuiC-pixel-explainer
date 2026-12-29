---
cursor:
  subagentId: "bc-6c58b904-0eb3-50db-b813-08ef23b1ee71"
---

# API-89 ship — Admin OpenDesign provider snapshots

## Outcome

Manual OpenDesign provider state is live: sidecar JSON + `GET/PUT /api/providers`, Admin **供應商** tab (% bar + edit + cost helper). No OD scrape/API invent. No secrets in chat.

## Stamp / deploy

| Layer | Stamp / note |
|-------|----------------|
| FE live | **`frontend-next-20261117-090507-api90`** (sibling full FE deploy already included Admin providers from shared `frontend-template`; **no second FE cutover** to avoid colliding with Overview heatmap / dsh tutorial) |
| Sidecar | `cachedeep-opcpay` rebuilt with `lib/providers.js` + `CD_PROVIDERS_PATH` |
| Caddy | `handle /api/providers*` → `:8790` |
| Seed | `/opt/cachedeep/config/providers.json` (store mirror `internal/config/providers.json`) |

## Seed (Kyle locks)

| Field | Value |
|-------|-------|
| plan | Go Plus |
| monthlyUsdCost | 14 |
| periodEndsAt | 2026-12-15 |
| codingRemainPct | 98 |
| windowResetsAt | **2026-11-22T14:25:00.000Z** (from ~2026-11-17T08:55:00Z + 5d5h30m) |
| paygUsd | 20.10 |
| resetCards | 0 (pending 48h after first sub — in notes) |
| multipliers | Flash 0.5× / Eco 0.27× |

## API smoke

- Unauth `GET /api/providers` → **401**
- Site-admin token → **200**, `codingRemainPct=98`, `manual_only=true`, helper `effectiveMultiplier≈0.431` @ 70/30 mix
- Auth: `CD_SITE_ADMIN_TOKEN` **or** New API admin/root session

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/provider-od-overview.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/provider-od-edit.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/provider-od-helper.png`

(Proof pages rendered from live API seed + Admin CSS; Admin browser gate requires console login.)

## Docs

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/admin-providers.md`

## Files

### Sidecar
- `internal/opcpay-sidecar/lib/providers.js` (new)
- `internal/opcpay-sidecar/server.js`
- `internal/opcpay-sidecar/docker-compose.yml`
- `internal/opcpay-sidecar/README.md`
- `internal/config/providers.json` (seed)
- `internal/caddy-Caddyfile.prod`

### Admin UI (template SoT; also on live via api90)
- `internal/frontend-template/admin.html`
- `internal/frontend-template/volt/admin.js`
- `internal/frontend-template/volt/admin.css`
- `internal/cachedeep-web/public/volt/admin.js` (+ css mirrored)

## Out of scope (per plan)

Auto-login OD scrape; reset-card purchase automation; multi-provider vault encryption.

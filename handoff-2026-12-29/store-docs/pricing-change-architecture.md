# Fast pricing change architecture

Updated: 2026-11-18 (UTC) · Task **API-103** (half official both windows) · prior **API-94** SSOT / **API-93** list seed.

**API-103 lock:** sell at **0.5× official DeepSeek Flash in peak and off-peak** (same UTC windows + CN holidays). Peak → `group_ratio=0.5` → $0.15/$0.003/$0.60; off-peak → `0.25` → $0.075/$0.0015/$0.30. Marketing =「官方一半」; **detailed dollar tables on docs only**. Sidecar flips New API `GroupRatio` on a ≤1 min timer. etag `pricing-v3-half-official`.

## Problem (today)

A list-price change currently fans out across:

| Touchpoint | Why it hurts |
|------------|--------------|
| `volt/brand.js` `PRICING` | Build-time constants; overlay/dictionaries import it |
| `volt/dictionaries.js` | Interpolates amounts into i18n strings at module load |
| Static HTML (`index` / `docs` / admin preview) | Fallback numbers baked into markup |
| `volt/pricing.json` | Static file under frontend export; needs rebuild/deploy to change |
| New API `GroupRatio` | Live billing; edited separately in stock Admin or by hand |
| Full FE rebuild + Caddy `/srv` sync | Minutes of build + CF cache risk for every dollar tweak |

Result: a “simple” price change is a multi-file FE rebuild **plus** a separate billing edit. Too slow for ops.

`pricing-feed.js` + `pricing-boot.js` already fetch JSON and mutate `brand.js` in place — that is the right **read** pattern. What is missing is a **live writeable SSOT** and a **one-shot GroupRatio sync**.

## Goal

Change public list price **and** live New API billing in **one Admin save or one script**, target **≤5–10 minutes** wall-clock (usually under 1 minute when sidecar + token are live). No FE rebuild required for amount changes.

**Non-goals**

- Do **not** invent fake per-request cache-token display / fabricated hit rates.
- Do **not** rewrite `model_ratio` / `completion_ratio` / `cache_ratio` for promotions (prefs locked: sell via `group_ratio`).
- Do **not** expose `deepseek-v4.1-flash-eco` as a second public model.
- Copy headlines stay locked in prefs; Admin edits **amounts / ratios**, not the marketing one-liner unless explicitly extended later.

## Single source of truth

**Live file:** `/opt/cachedeep/config/pricing.json`  
**Store mirror:** `internal/config/pricing.json`  
**Static fallback (read-only seed):** `volt/pricing.json` inside the FE export (last-known / offline only)

Same operational pattern as `site.json` (announce / cache-hit-free promo).

### Schema (API-103)

See live seed `internal/config/pricing.json`. Key fields:

- `official_peak` / `official_off_peak` — DeepSeek Flash list dollars
- `standard.peak` / `standard.off_peak` — our half-official tiers (`group_ratio` 0.5 / 0.25)
- Flat `standard.{group_ratio,input_*}` — **active window** dollars (derived from now)
- `schedule.peak_windows_utc` — Mon–Fri UTC 01:00–04:00 and 06:00–10:00
- `active_window` — `peak` | `off_peak`
- `etag` — `pricing-v3-half-official`
- CN holidays: maintained list in sidecar `lib/cn-holidays.js` (**2026** covered; 国办发明电〔2025〕7号)

### Derivation rules (keep dollars ↔ ratio honest)

Official peak card stays locked. Sell dollars = `official_peak × group_ratio` (base stays peak miss):

| Window | `group_ratio` | miss / hit / out |
|--------|---------------|------------------|
| Peak | **0.5** | $0.15 / $0.003 / $0.60 |
| Off-peak | **0.25** | $0.075 / $0.0015 / $0.30 |

Promo tier is independent of the window flip. CacheRatio hit-free promo stays on `site.json`.

## Read path (homepage / docs / console / admin preview)

1. `GET /api/public/pricing` → live SSOT (no-cache).
2. Fallback: `GET /volt/pricing.json` (static seed).
3. Fallback: `localStorage` last-known → embedded `FALLBACK_PRICING` in `pricing-feed.js`.

Consumers:

| Surface | Mechanism |
|---------|-----------|
| Landing pricing card | `pricing-boot.js` → mutates `PRICING` + `data-cd-price-*` DOM |
| Docs price table | same `data-cd-price-*` attributes |
| Console | no public list card required; usage still from New API logs (real tokens only) |
| Admin Ops preview | `loadPublicPricing` + optional editor |

`brand.js` / dictionaries keep numbers only as **cold fallback**. After boot, live feed owns displayed amounts. Future cleanup: make dictionary price strings templates filled at paint time (optional; not required for MVP once boot mutates `PRICING` before late paints).

## Write path (Admin)

| Method | Path | Auth |
|--------|------|------|
| `GET` | `/api/public/pricing` | public |
| `GET` | `/api/pricing` | public (same payload; ops alias) |
| `PUT` | `/api/pricing` | `CD_SITE_ADMIN_TOKEN` **or** New API admin/root session |

`PUT` body = partial or full pricing object. Sidecar:

1. Normalize + derive missing dollar/ratio fields.
2. Atomic write `/opt/cachedeep/config/pricing.json`.
3. Sync New API `GroupRatio` (see below).
4. Return `{ ok, pricing, billing_sync }`.

Homepage/docs pick up the change on next fetch (**no reboot, no FE rebuild**).

Optional later: Admin “mirror static seed” button that also writes `frontend-live/volt/pricing.json` so fallback stays fresh — not required for the happy path.

## New API GroupRatio sync

Billing stays on locked base ratios; **sell via `group_ratio` only**.

```http
PUT /api/option/
Authorization: Bearer <CD_NEWAPI_ADMIN_TOKEN>
New-Api-User: 1
Content-Type: application/json

{
  "key": "GroupRatio",
  "value": "{\"default\":0.25,\"standard\":0.25,\"promo\":0.225}"
}
```

Sidecar helper mirrors `syncNewApiCacheRatio`:

- Merge onto existing GroupRatio map (do not wipe unrelated groups).
- Always write intent to `/opt/cachedeep/config/billing-override.json` (`GroupRatio` section) even if token unset.
- Persist `billing_hook.last_sync` / `last_error` on the pricing file or sibling override.

**Promo / cache-hit-free** remains a separate hook (`CacheRatio` via site-config). List-price changes must not flip `cache_ratio`.

## One deploy / script path (≤5–10 min)

### Happy path A — Admin UI (target &lt;1 min)

1. Open `https://cachedeep.com/admin/` → Ops.
2. Edit standard miss (or group_ratio) → Save.
3. Confirm `billing_sync.ok` and spot-check landing card + a tiny `/v1` smoke charge.

### Happy path B — CLI on VPS

```bash
# From store / VPS checkout of opcpay-sidecar
node scripts/apply-pricing.mjs \
  --standard-ratio 0.25 \
  --promo-ratio 0.225 \
  --sync
```

Script writes `pricing.json`, derives dollars from peak, PUTs GroupRatio. Optional `--dry-run`.

### Happy path C — first-time wire-up (one-time, still ≤10 min)

1. Deploy sidecar with `lib/pricing.js` + routes.
2. Caddy: proxy `/api/public*` and `/api/pricing*` → sidecar `:8790` (same as site-config).
3. Seed `/opt/cachedeep/config/pricing.json` from store mirror.
4. Ensure `CD_NEWAPI_ADMIN_TOKEN` in `/opt/cachedeep/secrets/newapi-admin.env`.
5. Restart sidecar only (not full FE rebuild).
6. `curl -sS https://cachedeep.com/api/public/pricing | jq .standard`

After step 6, **future** price changes use A or B only.

## MVP (shipped with this doc when small)

| Piece | Status intent |
|-------|----------------|
| `internal/config/pricing.json` SSOT seed | yes |
| Sidecar `lib/pricing.js` + GroupRatio sync | yes |
| `GET /api/public/pricing`, `PUT /api/pricing` | yes |
| `scripts/apply-pricing.mjs` | yes |
| Caddy handles for `/api/public*` `/api/pricing*` | yes |
| Admin Ops edit form → PUT | yes |
| `pricing-feed` prefers `/api/public/pricing` | yes |
| Live VPS deploy of sidecar/Caddy | ops follow-up (needs host push) |
| Remove all hardcoded dictionary interpolations | follow-up (boot mutation covers display) |

## Rollout checklist

1. Confirm API-93 list numbers already in prefs / `volt/pricing.json` (0.075 / 0.0015 / 0.30).
2. Land sidecar + Caddy routes; seed config file.
3. Admin PUT once with current numbers + `force_billing_sync` → verify GroupRatio.
4. Purge/soft-refresh CF only if old static JSON was edge-cached (live API path should be `Cache-Control: no-store`).
5. Update `docs/backend-runbook.md` §5 and `docs/backend-api-contract.md` §4.3 to point here as the change procedure.
6. Stop editing `brand.js` for price changes; only bump fallbacks when doing a deliberate FE release.

## Related

- Prefs: list pricing + billing base locks — `preferences.md`
- Announce / CacheRatio promo — `docs/announce-promo.md`
- Groups table — `docs/backend-runbook.md` §5
- Feed helpers — `internal/frontend-template/volt/pricing-feed.js`, `pricing-boot.js`

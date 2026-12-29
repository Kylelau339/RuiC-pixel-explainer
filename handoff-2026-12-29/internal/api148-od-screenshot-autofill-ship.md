---
cursor:
  subagentId: "bc-23af1ec0-ec0b-5811-b7ed-319eb0bd92dc"
---

# API-148 ship — OD screenshot autofill + local % drain

**Stamp:** Admin FE `admin.js?v=api148-01` / `admin.css?v=api148-01` · sidecar rebuild `cachedeep-opcpay`  
**Live FE tree:** overlay-only onto `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (no whole-tree flip)  
**Outcome:** Admin Providers accepts OD dashboard screenshot → CacheDeep `deepseek-v4.1-flash` vision autofill; incomplete window paste blocked; Coding Plan % best-effort drain from our consume logs using OD public credit math.

## How to use

1. Open `https://cachedeep.com/admin/#providers` (admin session).
2. Edit account → upload or paste OD Plus billing screenshot → **解析截圖**.
3. Confirm % / countdown / PAYG / reset cards → **儲存快照** (countdown like `6d 1h` also accepted).
4. Table % thereafter = snapshot baseline − local drain estimate; re-screenshot periodically (36h stale warn).

## % drain (assumptions)

| Item | Value / source |
|------|----------------|
| Plus 7-day Coding Plan pool | **$74** ([model-credits](https://open-design.ai/model-credits/)) |
| Flash burn | face USD × **0.5** |
| Eco burn | face USD × **0.27** |
| Face USD | New API consume logs via existing `burnUsdFromLog` (supplier list rates) |
| Formula | `effectivePct = (74×baseline%/100 − ΣcodingBurn) / 74 × 100` |
| Missing | Live OD quota; non-CacheDeep OD usage; PAYG after Coding Plan; reset cards; other workspaces |

No OD Control Key / cookie scrape in this ship (API-147 option D still optional later).

## Deploy

| Layer | Action |
|-------|--------|
| Sidecar | `lib/providers.js`, `lib/providers-vision.js` (new), `server.js` → build + recreate `cachedeep-opcpay` |
| FE | Overlay `volt/admin.js`, `volt/admin.css`, `admin/index.html` only · cache-bust `api148-01` |
| Secrets | Vision uses `CD_EXT_TRIAL_KEY` (mounted); optional `CD_PROVIDERS_CHAT_KEY` later — **never in chat/store** |
| Backup | `/opt/cachedeep/backups/opcpay-api148-*`, `frontend-api148-*` |

## Smoke (2026-11-23 ~13:33Z)

| Check | Result |
|-------|--------|
| `POST …/parse-screenshot` synthetic OD UI | **72%**, `6d 1h 12m` → `windowResetsAt`, PAYG 20.10, cards 1, confidence 1 |
| `PUT` overdue window + new % | **400** `window_overdue_incomplete` |
| `PUT` + `windowCountdownText: 6d 1h` | **200**; live row window ~2026-11-29; warnings cleared |
| `GET /api/providers` | `vision_autofill: true`, `drain_logs_ok: true`, `od_refs.plus_window_coding_usd: 74`, display % ≈ 71.98 from baseline 72 |

## Proofs

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api148-od-synthetic-dashboard.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api148-parse-result.json`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api148-providers-smoke.json`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api148-proof.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api148-proof.png`

## Docs / prefs

- `docs/admin-providers.md` (rewritten for screenshot + drain)
- `preferences.md` upstream credit line
- `internal/opcpay-sidecar/README.md` routes
- Prior diagnosis: `internal/api147-od-autotrack.md`

## Files touched

- `internal/opcpay-sidecar/lib/providers.js`
- `internal/opcpay-sidecar/lib/providers-vision.js` *(new)*
- `internal/opcpay-sidecar/server.js`
- `internal/frontend-template/admin.html` + `volt/admin.js` + `volt/admin.css`
- `internal/cachedeep-web/out/admin/index.html` + public/out volt mirrors
- `internal/config/providers.json` (live sync)

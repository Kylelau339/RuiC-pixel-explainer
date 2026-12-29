---
cursor:
  subagentId: "bc-1217ddd4-f6d6-55bd-97f1-b3a84b6984fc"
---

# Ship: API-117 — Google Tag Manager `GTM-M3LJ8TJK`

Updated: 2026-11-19 (Asia/Taipei) · **COMPLETE**

## Goal

Manual GTM install on live CacheDeep FE — one container per page, immediately after `<head>`, plus noscript iframe after `<body>`. No separate GA4 Measurement ID.

## Container

| Item | Value |
|------|-------|
| GTM ID | **`GTM-M3LJ8TJK`** (locked in `preferences.md`) |
| Head | `gtm.js?id=GTM-M3LJ8TJK` + `dataLayer` / `gtag('js', new Date())` |
| Body | standard `ns.html?id=GTM-M3LJ8TJK` noscript iframe |

## Code

Live HTML is fidelity-ported from `frontend-template` via `emit-static-html.mjs` (Next `layout.tsx` alone would be overwritten). GTM added in all three places; emit is idempotent.

| Piece | Path |
|-------|------|
| Template HTML (all 6 pages) | `internal/frontend-template/{index,console,docs,status,privacy,admin}.html` |
| Emit safety + marker `api117-gtm` | `internal/cachedeep-web/scripts/emit-static-html.mjs` |
| Next root layout (`Script` beforeInteractive + noscript) | `internal/cachedeep-web/app/layout.tsx` |
| Prefs lock | `preferences.md` — GTM ID locked `GTM-M3LJ8TJK` |

Pages covered: `/` `/console/` `/docs/` `/status/` `/privacy/` `/admin/` (admin included; exclude not needed).

## Deploy

| Item | Value |
|------|-------|
| Mounted stamp | **`frontend-next-20261118-052440-api104scrub3`** (Docker `/srv` mount) |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp (unchanged) |
| Method | HTML-only tar sync **into mounted stamp** + **`caddy reload` only** |
| Marker | `cachedeep-web next-export 2026-11-19T15:51:08.773Z api117-gtm` |

No empty-stamp flip / no force-recreate (race-safe pattern from API-104/109).

## Live smoke

| URL | `GTM-M3LJ8TJK` count |
|-----|----------------------|
| https://cachedeep.com/ | **2** (js + noscript) |
| https://cachedeep.com/console/ | **2** |
| https://cachedeep.com/docs/ | **2** |
| https://cachedeep.com/status/ | **2** |
| https://cachedeep.com/privacy/ | **2** |
| https://cachedeep.com/admin/ | **2** |

Head placement: `<!-- Google Tag Manager -->` immediately after `<head>`.

## Evidence

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api117-gtm-head.png`

## Out of scope

- No GA4 Measurement ID invent
- No public admin-notes copy changes
- No Caddy / sidecar rebuild

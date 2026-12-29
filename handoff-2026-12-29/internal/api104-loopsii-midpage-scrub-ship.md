---
cursor:
  subagentId: "bc-a8df1dea-2a23-51d5-a713-d40fc13da537"
---

# API-104 — Loopsii mid-page scrub · SHIPPED

Updated: 2026-11-18 (UTC)

## Goal

Scrub crawlable Loopsii leftovers in homepage mid HTML (why stack / highlights / folders / roadmap + spreadsheet lines). Wire `data-i18n`. Keep layout. Preserve API-106 docs-without-Admin.

## Live (current)

| Item | Value |
|------|-------|
| Rebase base | `frontend-next-20261118-052746-api106docs` (223 files; **not** empty `…-052333-api106docs`) |
| **Serving tree** | `frontend-next-20261118-052440-api104scrub3` (**Docker `/srv` mount target**, in-place sync) |
| Symlink | `/opt/cachedeep/frontend-live` → that mounted dir |
| Marker | `<!-- cachedeep-web next-export … api104-on-106 -->` |
| Method | Overlay safe scrub index onto api106 tree → sync **into mounted stamp** + **`caddy reload`** (no force-recreate) |
| volt / files | 27 volt · **223** files |
| CF purge | zone `ed36135ee4a3f99f9b86459dde0d0558` |

## Scroll / animation hotfix

`_astro/home…js` Stack `initOffer()` requires `[data-loopsii-price]`. Safer scrub also keeps original `data-app` ids (`notion`/`loom`/…) and non-zero `data-price` + `$N/yr` swap-ins.

**Docker note:** bind-mount resolves `frontend-live` at container start. Symlink flips alone do not change `/srv`. Prefer **in-place sync into mounted directory** + `caddy reload`.

Headless proof after cutover: `<html class="… lenis … cd-loader-released …">` — **no stuck `is-loading`**.

### Follow-up scroll unlock (`overlay` `?v=api104-03`)

Timeout release left `cd-force-scroll` + `.lenis` → `overflow: hidden !important` while Lenis was inactive (page stuck). Fix in `volt/overlay.js` / `overlay.css`: if Lenis is not running after force-release, add **`cd-native-scroll`** and force `overflow: auto`. Synced in-place into mounted stamp + `caddy reload`.

## Poison verify (public HTML)

Zero: `Loom`, `Bonsai`, `Toggl Track`, `Wispr`, `Hold fn`, `LOOP Live`, `$948`.  
Docs: `/admin` = 0, `Admin` = 0 (控制台 kept).

## Source

- `internal/frontend-template/index.html` — scrub + JS-safe Stack contracts
- `internal/frontend-template/volt/dictionaries.js` — en / zh-Hant / zh-Hans mid keys; `why.sub` no spreadsheet
- `internal/frontend-template/index.pristine.html` — archive only (not shipped)
- Port mirror: `internal/cachedeep-web/public/volt/`

## Screenshots (absolute)

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api104-restore-hero.png` — live hero after loader
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api104-why-stack.png` — why/stack scrub proof
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api104-highlights-beat.png` — highlights beat proof
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/api104-roadmap.png` — roadmap CacheDeep (no LOOP) proof

Mid-section shots are content proofs (live `.stack`/`.highlights`/`.roadmap` stay CSS-hidden via `overlay.css`).

## Note

No GitHub PR (store → VPS). Empty `…-052333-api106docs` must never be targeted again.

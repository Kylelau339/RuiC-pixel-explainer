---
cursor:
  subagentId: "bc-aec091d8-ff41-5b57-ac94-7b0b115afa14"
---

# API-140 — free-days poster fix (overlay-only)

## Diagnosis
- `promo.freeApi.active` was already `true` on `/api/site-config`.
- Fresh browser: modal could open; failures were mostly **same-day dismiss** (`cd_free_days_popup_dismiss_ymd_v1`) plus **stamp-race fragility** (popup depended on `site-announce` module instance / query-string graph after live overlays).
- Deploy rule observed: overlay only onto current live (`api141-auth-fit-motion`); console/docs/pricing kept.

## Fix (live overlay)
- `volt/free-days-popup.js?v=api140-poster-01` — self-fetch site-config (+ retry), `?fdp=1`/`?poster=1` bypass dismiss, expose `window.__cdFreeDaysPopup`.
- `volt/free-days-popup.css?v=api140-poster-01` — z-index raised to 10050 / 10040.
- `index.html` script/css hooks bumped; `poster.html` CTA remains `target="_top"`.

## Proofs
- `media/frontend/api140-poster-fix-open.png`
- `media/frontend/api140-poster-fix-dismiss.png`
- `media/frontend/api140-poster-fix-force.png`

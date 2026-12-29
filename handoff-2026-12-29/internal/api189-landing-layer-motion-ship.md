---
cursor:
  subagentId: "bc-64c05425-80d4-5ac2-ba0d-be1a40f1d2aa"
---

# API-189 — Canva layer motion on landing (ship)

**Status:** live on `https://cachedeep.com/`  
**Stamp:** `api189b-layer-motion` · marker `API189-LAYER-MOTION.txt`  
**When:** 2026-11-28 09:01 HKT (initial) · **fix 09:29 HKT** (`api189b`)  
**Backup:** `/opt/cachedeep/backups/api189-20261128T010119Z/` · fix `/opt/cachedeep/backups/api189b-20261128T012903Z/`  
**Method:** overlay-only onto `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion`

## What shipped

| Item | Detail |
|------|--------|
| Canva export | PPTX extract for hero / about / capabilities / cta / work-1 → RGBA cutouts |
| Depth planes | 3 WebP planes per section (`back` / `mid` / `front`) |
| Motion | Scroll parallax + **pointer tilt on all wired arts** + front drift; reduced-motion → flat JPG |
| Wired sections | Hero, About, Capabilities, DeepSelect work-1 |
| CTA | Layers exported + on disk; **not wired** — CTA art section removed in API-140 |

## Fix `api189b` (Kyle: only Hero reacted)

**Root cause:** pointer tilt was `pointer: true` only on `.hero-art`. About / Capabilities / Work-1 had scroll-only coeffs and `loading=lazy` planes; any single plane `error` also stripped `is-live`.

**Fix:**
- Enable pointer tilt on About, Capabilities, Work-1 (same coeffs family as Hero, amplified)
- Eager-load all planes; `is-live` after back+mid load (don’t kill on one error)
- IntersectionObserver `is-inview` + stronger scroll `--cd-sx` / `--cd-syf`
- Front drift via `--cd-fx`/`--cd-fy` (no fighting CSS `transform`)
- Work selector: `.work-card[data-od-id="deepselect-card"] .img`

## Overlay files

| Path | Role |
|------|------|
| `index.html` | stamp `api189b-layer-motion` + CSS/JS busts |
| `volt/cd-layer-motion.js` | wrap arts → planes; parallax / tilt / drift |
| `volt/cd-layer-motion.css` | plane stack + reduced-motion |
| `od-landing/assets/layers/{hero,about,capabilities,cta,work-1}/` | `*.webp` + `planes.json` |
| `API189-LAYER-MOTION.txt` | marker |

Store mirrors: `internal/cachedeep-web/out/` + `public/volt/` + `public/od-landing/assets/layers/`.  
Cutout archive: `media/canva-layers/`. Docs: `docs/canva-hero-layers.md`.

## Motions (3 intentional)

1. **Scroll parallax** — back/mid/front translate at different rates vs viewport.
2. **Pointer tilt** — desktop pointer on Hero **and** About / Capabilities / Work-1.
3. **Front drift** — gentle sine float on front plane.

## Proofs

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/`

| File | Shows |
|------|-------|
| `api189-hero-desktop.png` | Initial hero |
| `api189-about-desktop.png` / `api189-capabilities-desktop.png` / `api189-work1-desktop.png` | Initial stills |
| `api189-layer-motion.webm` / `.mp4` | Initial motion |
| `api189-hero-fixed.png` | Fix — hero tilt |
| `api189-about-fixed.png` | Fix — About tilt live |
| `api189-capabilities-fixed.png` | Fix — Capabilities tilt live |
| `api189-work1-fixed.png` | Fix — Work-1 tilt live |
| `api189-layer-motion-fixed.webm` / `.mp4` | Fix — About→Capabilities→Work-1 motion |

Measured after fix: each of About / Capabilities / Work-1 has `.cd-layer-stage.is-live` + 3 planes; `--cd-mx`/`--cd-my` move on pointer; `--cd-sy` moves on scroll.

## Verify

```bash
curl -sS https://cachedeep.com/ | grep -o 'api189b-layer-motion' | head -1
curl -sS -o /dev/null -w '%{http_code}\n' https://cachedeep.com/volt/cd-layer-motion.js?v=api189b-layer-motion
```

## Notes

- Free Canva: no transparent PNG export → PPTX media extract instead.
- CTA planes stay under `layers/cta/` for a future CTA restore; do not reintroduce Nº 07 without product ask.

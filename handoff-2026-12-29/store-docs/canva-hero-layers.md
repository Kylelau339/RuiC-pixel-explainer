# CacheDeep Canva layered collages

Updated: 2026-11-28 Asia/Hong_Kong · API-189

Flat OD landing JPGs separated via Canva **Separate image layers**, then exported as PPTX → full-res RGBA cutouts → 3 depth planes (back / mid / front) as WebP for landing motion.

## Done (separated + wired)

| Asset | Canva design | Shortlink | Live motion |
|-------|----------------|-----------|-------------|
| hero.jpg | [DAHcHsWYm8U](https://www.canva.com/design/DAHcHsWYm8U) | https://canva.link/pxm8x7k0un1cldz | Yes — hero-art |
| about.jpg | [DAHcHph8ero](https://www.canva.com/design/DAHcHph8ero) | https://canva.link/1f1com10lof8ub2 | Yes — about-art |
| capabilities.jpg | [DAHcHlSsJuI](https://www.canva.com/design/DAHcHlSsJuI) | https://canva.link/zivfosuh8g3s3rv | Yes — capabilities-art |
| cta.jpg | [DAHcHhO5TzU](https://www.canva.com/design/DAHcHhO5TzU) | https://canva.link/or5oy3rssc1jrg1 | Assets ready; **CTA Nº 07 section removed** in API-140 (not reintroduced) |
| work-1.jpg | [DAHcHp-KOo8](https://www.canva.com/design/DAHcHp-KOo8) | https://canva.link/llil725iqe5s4ju | Yes — DeepSelect work card |

## Export path (Free plan)

Transparent PNG export needs Pro. Working path:

1. `export-design` → **PPTX**
2. Unzip `ppt/media/*.png` (native-size RGBA cutouts)
3. Composite by Canva element depth into `back.webp` / `mid.webp` / `front.webp`

## Store + live assets

| Location | Contents |
|----------|----------|
| `media/canva-layers/{hero,about,capabilities,cta,work-1}/` | Named cutouts + `manifest.json` + `planes/` |
| `internal/cachedeep-web/{public,out}/od-landing/assets/layers/{section}/` | `back|mid|front.webp` + `planes.json` |
| Live | `/opt/cachedeep/frontend-live/od-landing/assets/layers/` |

## Motion (API-189 / `api189b`)

Stamp: `api189b-layer-motion` · overlay `volt/cd-layer-motion.{js,css}`

1. Scroll parallax (depth planes)
2. Pointer tilt on Hero **and** About / Capabilities / Work-1
3. Front-plane drift

`prefers-reduced-motion: reduce` → flat JPG only.

**api189b fix:** initial ship only tilted Hero (`pointer: true` sole); other arts looked dead. Now all four share pointer + stronger scroll; planes load eager.

## Blocked (Canva credit quota)

work-2, testimonial, lab-1…5, method-1…4 — upload OK path ready; separate failed with `quota_exceeded`. Resume when credits refresh.

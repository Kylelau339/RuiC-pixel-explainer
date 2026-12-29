---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# Kyle fix2 — handoff / i18n / blur / empty grid / mid

## Production

- **dpl:** `dpl_4yDiVNgutvFQs88w2CoPFEsDmu5p`
- **URL:** https://volt-api-tan.vercel.app
- **overlay.js:** `cc12da4761454d48744857dd02dccbaaefec4c8d`
- **overlay.css:** `1fed09bae3fbdd436ac17660bf647af89481e8c3`
- **dictionaries.js:** `9af711cffe085f357e76881d9a7580caa382f0fb`

## Fixes

1. **Handoff** — hide intro logo / canvas / hero titles during `is-loading`; fade in on `cd-loader-released`; `snapIntroLogo()` kills GSAP mid-flight.
2. **zh-Hant** — expand dict (labels + mid); force re-apply after Title remounts; flatten lead to one span (`collapseTitleClones`); capture-phase lang clicks.
3. **Blur** — `.intro_overlay { display:none; backdrop-filter:none }` (was full-viewport blur veil).
4. **Empty grid** — hide `.intro` (was `h-[calc(var(--screen-h)*2.5)]` ≈ 2250px empty sticky).
5. **Mid** — hide `.highlights` / `.stack` / `.features`; inject `.cd-mid` two beats (cache-hit + console/docs).

## Local proof

- Mouse-click 繁 → Chinese headline/lead/labels; 1 lead node; no 1/6 fluff; `scrollH`~2970; no intro_overlay blur.
- Recording: `/opt/cursor/artifacts/cachedeep-kyle-fix2-verify.mp4`
- Shots: `/opt/cursor/artifacts/fix2-*.png`
- Status: `/cursor/stores/self/docs/frontend-status.md`

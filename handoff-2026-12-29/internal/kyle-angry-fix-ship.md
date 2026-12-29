---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# Kyle angry-pass — local proof then ship

## Production

- **dpl:** `dpl_2M7pcfGWQBZmds61ThEao23BChSh`
- **URL:** https://volt-api-tan.vercel.app
- **overlay.js sha1:** `e3d27cd4cd358d4b7e27aa49db947a6e94e85428`
- **overlay.css sha1:** `7b6c28a1bf2bc5ef810a2eeeac59ba931bae72d5`

## Root causes fixed

| Item | Cause | Fix |
|------|--------|-----|
| Photo1 loader position | Wordmark in flex column pulled optical center | Absolute wordmark; chip centers on stack mark (`dCenter=0`) |
| Scroll too short | Prior DOM cuts crashed home.js / Lenis | Keep mid sections in DOM; CSS-hide fluff only (`scrollH`~12.9k) |
| Photo2 missing logo | Visible mark is `.intro_mark` lottie C over mosaic, not `.hero-el_mark` | `putDeepStack` into `.intro_mark` + MutationObserver |
| Photo3 CTA contrast | White-on-light | Force black `.btn_text-wrapper` |
| Photo4 not clickable | Canvas hit-testing + weak wiring | `pointer-events:none` on `.canvas_parent`; capture-phase `location.assign('/console.html')` |
| Pricing toggle | Was OK after scroll restore | Verified List rates → vs peak |

## Local evidence

- Recording: `/opt/cursor/artifacts/cachedeep-local-verify.mp4` (videoReview: all 5 pass)
- Shots: `/opt/cursor/artifacts/fix-{loader,hero-mark,cta,console,scroll,pricing-toggled}.png`
- SoT: `/cursor/stores/self/internal/frontend-template/volt/overlay.{js,css}`
- Status: `/cursor/stores/self/docs/frontend-status.md`

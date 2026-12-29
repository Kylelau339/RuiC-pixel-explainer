---
cursor:
  subagentId: "bc-f3ffebfb-e238-5ade-aa78-267dd785ce11"
---

# Loopsii production redeploy

## Result

- **New deployment:** `dpl_E2g3D544NdmeM7w6kEZT1bDWdA7e`
- **Project:** volt-api / `prj_FDt3aCWBaJ14JqtNddfeBMACP3mq`
- **Team:** `team_OvV204h1pQ0HipgWO7iVaMl1`
- **Target:** production
- **URL:** https://volt-api-tan.vercel.app
- **readyState:** READY
- **Replaced broken deploy:** `dpl_BZesjhucH7AWhVocLawRabYj9m9P` (cachedeep hooks)

## Deploy method

- Created deployment with `forceNew=1`, `skipAutoDetectionConfirmation=1`, `projectSettings.framework=null`
- Files referenced by SHA/size from `/tmp/cd-final-files.json` (140 files); digests already present in Vercel file store

## Production verification (GET https://volt-api-tan.vercel.app/)

| Check | Result |
|-------|--------|
| `Content-Length` / body size | **369549** |
| `stack_app--loopsii` | present |
| `stack_app--cachedeep` | absent |
| `data-loopsii-price` | present |
| `cd-wordmark` | present |
| `volt/overlay.js` `classList.remove("lenis-stopped")` | present |
| `cd-force-scroll` in same `classList.add(...)` as `cd-loader-released` | present |
| `/video/footer-dual.mp4` | 200 |
| `/video/footer.mp4` | 200 |
| Index sha prefix | `7d8068d222d3` |
| Overlay sha prefix | `520cd9965c63` |

---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# Console restyle (landing craft)

## Changes

- New `volt/console.css` — light grid, Saans, lime `#c4f041`, pill Deep-stack topbar (Home / Docs / 繁简EN)
- Force light; theme toggle hidden
- zh-Hant default + Hans/en via `console.*` dictionary keys
- Stripped “Mock New API…” / mock-tone footnotes from user-visible copy
- Register / Login as restrained panels (not grey card hero stack)
- Mock auth/keys flow kept working in-browser

## Proof

- `media/frontend/console-auth-zh.png`

## Production

- **dpl:** `dpl_BmrX2sx5fiLbXvJiFc9Y4RvAXGb2` (includes prior amount/headline/docs/nav batch)
- URL: https://volt-api-tan.vercel.app/console.html

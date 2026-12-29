---
cursor:
  subagentId: "bc-af978642-3848-56b7-846e-bf5468842c14"
---

# Deep stack deploy result

- **dpl id:** `dpl_Bjj9WJiRk671NkHAxb5ciEEvj8Bi`
- **readyState:** `READY`
- **production URL:** https://volt-api-tan.vercel.app/
- **unique URL:** https://volt-fj2mtxcat-minecarftbasketball-4122.vercel.app/
- **teamId:** `team_OvV204h1pQ0HipgWO7iVaMl1`
- **project:** `prj_FDt3aCWBaJ14JqtNddfeBMACP3mq` / `volt-api`
- **target:** production
- **files:** 143 sha refs (`forceNew=1`, `skipAutoDetectionConfirmation=1`)

## Uploads

| digest | path | MCP `upload_file` |
|--------|------|-------------------|
| `6415f8a2…` | docs.html | success (this run) |
| `3ee6056c…` | volt/overlay.js | already in file store (CDN match; create accepted) |
| `5910fd71…` | volt/overlay.css | already in file store (CDN match; create accepted) |
| `e233ea50…` | console.html | already in file store (CDN match; create accepted) |
| `c76948dd…` | volt/patch-in-place.mjs | already in file store (CDN match; create accepted) |
| `9054e039…` | index.html | already in file store (CDN match; create accepted) |

Skipped as instructed: SVG b1/b2, `deep-stack-logo.js`.

## Verify

| Check | Result |
|-------|--------|
| `GET https://volt-api-tan.vercel.app/` contains `cd-stack` | **pass** |
| `GET /volt/deep-stack-logo.js` | **200** (3258 bytes) |

**verify:** pass

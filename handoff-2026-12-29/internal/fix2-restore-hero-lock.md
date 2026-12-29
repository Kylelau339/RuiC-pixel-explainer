---
cursor:
  subagentId: "bc-a0739226-faa9-5ba5-a117-9eebdd8df90a"
---

# Fix2 restore + locked hero

## What

Restored frontend **code** to kyle-fix2 ship (`dpl_4yDiVNgutvFQs88w2CoPFEsDmu5p`), then applied **only** locked hero copy.

## Restore source

Exact fix2 SHAs recovered from `/agent/cachedeep-site/.vercel/output/static` (+ `/tmp/cd-seed2` volt trio):

| File | sha1 |
|------|------|
| overlay.js | `cc12da4761454d48744857dd02dccbaaefec4c8d` |
| overlay.css | `1fed09bae3fbdd436ac17660bf647af89481e8c3` |
| dictionaries.js (pre-hero) | `9af711cffe085f357e76881d9a7580caa382f0fb` |
| brand.js | `decf726e27586f8edadada71fc2e662289f0140b` |
| index.html (pre-hero) | `a378396a1b346946b0fb763330288d0a4ff37490` |
| console.html / docs.html | fix2 uids matched |

SoT rewritten under `/cursor/stores/self/internal/frontend-template/`; synced to `/agent/cachedeep-site/`.

## Hero lock (copy-only)

- zh-Hant headline `專打 DeepSeek` · chip `v4.1-flash` · lead `約官方高峰 0.5×，快取命中打骨折。長時間任務更省錢。`
- zh-Hans / en mirrors in dictionaries
- `hero.rotating.your` cleared so layout reads headline + chip

## Production

- **dpl:** `dpl_8BvGXHUi35V8BaJV2SjMqop51uA6`
- **URL:** https://volt-api-tan.vercel.app
- Live prove: headline/chip/lead locked; mid present; no `.cd-pricing`; intro hidden; overlay SHAs = fix2

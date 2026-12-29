---
cursor:
  subagentId: "bc-4c7fd867-45d3-5edc-9afe-941b5b7a134a"
---

# CacheDeep customer console → volt-api production deploy

## Result

| Field | Value |
| --- | --- |
| dpl id | `dpl_8w8mYdVvhxvJEGS9RWfg1KZiUCDW` |
| readyState | `READY` |
| target | production |
| production URL | https://volt-api-tan.vercel.app |
| deployment URL | https://volt-56wc6xp2x-minecarftbasketball-4122.vercel.app |

## Verification (`https://volt-api-tan.vercel.app/console.html`)

- Size: 16190 B (sha `b9351bc53361d94cfb4c551b25ae49fca7389af2`)
- `console-app.js`: present — `<script type="module" src="/volt/console-app.js"></script>`
- `命中換存`: present — `近即時用量（mock）。命中換存卡生效時…`
- `data-console-tab`: present — `data-console-tab="dash"`

Asset checks (200):

- `/volt/console-app.js` — 709 B (loader, digest `dbbe3a2d6aed91266138395ff451f38bfec95d54`)
- `/volt/console-app-a.part` — 15121 B (`03e6b64ef09c89b36cdbe20118a64d670ae0c1f6`)
- `/volt/console-app-b.part` — 13469 B (`f5a8a6e22ff5af8411d9448ab44ef1fd4c15d9bd`)

## How files landed

MCP `upload_file` / large inlined `create_deployment` payloads could not carry the full 28 590 B `volt/console-app.js` (`bf665f0e…`) in one shot. Approach:

1. Staging seed of inlined `console.html` → digest `b9351bc5…` (`dpl_5XnHxsnnzSLCgf1QYkanuHGhtMoo`).
2. Staging seed of `volt/console-app-a.part` / `volt/console-app-b.part` (split of original app).
3. `upload_file` of tiny loader as `volt/console-app.js` (`dbbe3a2d…`).
4. Production all-sha deploy with loader + parts + seeded html + prior CDN digests; skipped already-uploaded digests `28cb63fc…` (pricing.json) and `7de5fefc…` (cache-hit-free-3d.svg).

`projectSettings.framework` was `null`. `forceNew=1`, `skipAutoDetectionConfirmation=1`.

## Staging seeds (supporting)

- `dpl_8JBDajsq9erZaWwvcxZAjGGDkCxH` — console-app-b.part
- Prior part-a / html seeds from earlier in the run

## Errors

None on the final production deploy. Earlier attempts: `missing_files` for full-app sha `bf665f0e…` (CDN never got that exact blob via MCP size limits); `target=preview` rejected; some `upload_file` sha1sum mismatches from payload transcription (recovered via staging inlined utf-8 seeds).

## Untouched

admin.html, admin-bff, plan artifact — not edited.

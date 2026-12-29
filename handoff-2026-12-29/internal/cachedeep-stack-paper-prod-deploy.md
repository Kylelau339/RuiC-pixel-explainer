---
cursor:
  subagentId: "bc-d73071da-c659-56bb-81de-098ec091f0b2"
---

# CacheDeep stack paper → volt-api production

| Field | Value |
| --- | --- |
| deployment id | `dpl_APZaFs7dkVhrveh6z7gMSagCNw1Z` |
| readyState | READY |
| production URL | https://volt-api-tan.vercel.app |
| unique URL | https://volt-5sgk5fjl8-minecarftbasketball-4122.vercel.app |

## paper.js verification (production)

`GET https://volt-api-tan.vercel.app/_astro/paper.BdJHLWxu.js`

- sha `d018f73e1b8a2d55008eb0335e28e21b7d35f57f` (16864)
- contains `m=64` ✓
- contains `syncPlans` ✓
- does not contain `d+363` ✓

## Notes

- Seeded paper + overlays via MCP upload / anon temp seed; team create accepted those digests.
- cd-files.json had stale digests for `volt/console-app.js` and `volt/console-auth.js`; production create used store digests from prior prod (`49fe6477…` / `a3ed7494…`).

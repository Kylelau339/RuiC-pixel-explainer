---
cursor:
  subagentId: "bc-6a798d1c-513e-5aa3-959e-988db352f853"
---

# Upstream model id 1214 — repo sync 2026-12-22

Task follow-up: put the live production mapping and scrub into git so Kyle can fetch them. Repo `Kylelau339/RuiC-pixel-explainer`. PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/46  
Branch: `cursor/upstream-model-1214-f853`. **Do not merge. Do not deploy. Live VPS and New API were not changed.**

No secrets recorded. Channel keys were not printed.

## What was missing from git

Read live on 2026-12-22 (HKT morning):

- Host and container `/opt/cachedeep/routing-proxy/server.js` sha256 `cdf146e758c0a882ad17e7c9437042de0018a1654826af989afd541960109206`
- No live `lib/model-ids.js`
- All five OpenDesign channels (`1,2,4,5,6`, host `amr-link.open-design.ai`) have:

```json
{"deepseek-v4.1-flash":"deepseek-v4.1-flash-1214","deepseek-v4.1-flash-eco":"deepseek-v4.1-flash-1214"}
```

PR #46 at `025d08a` already scrubbed `deepseek-v4.1-flash-1214` back to the public name, and already mapped the Flash ability to that id. It did **not** record the live eco-ability mapping. Default git mapping still sent `deepseek-v4.1-flash-eco` upstream, which 404s.

Also missing relative to the live surgical scrub: hide/rewrite any model id ending in `-1214`, not only the known Flash alias.

`main` and the live pre-scrub backup are not the same file. Live still lacks main's `enforcePublicModelBody` helper. That older live drift was not copied into the branch. PR #46 stays based on `main` plus the public-name scrub.

Live consume-log triggers still scrub only `-eco`, not `-1214`. PR #46 already contains the `-1214` log scrub. Live scripts were not updated.

## Commit

`cb783cc311aaace09c1016ca0a5e93865ef2084a` on `cursor/upstream-model-1214-f853`.

Repo mapping is now:

| New API ability | OpenDesign upstream |
|---|---|
| `deepseek-v4.1-flash` | `deepseek-v4.1-flash-1214` |
| `deepseek-v4.1-flash-eco` | `deepseek-v4.1-flash-1214` |

Public id stays `deepseek-v4.1-flash`. Routing-proxy still sends the eco ability name for easy text. Mapping eco or either ability back onto eco or plain Flash is rejected by the helper.

## Both branches pullable

- `cursor/upstream-model-1214-f853` → `cb783cc311aaace09c1016ca0a5e93865ef2084a` (PR #46)
- `cursor/opcpay-pass-checkout-f0d1` → `2a4a1a0e5d18aa76e9677760bc94b307ba411e13` (PR #47, left unchanged)

```bash
git fetch origin cursor/upstream-model-1214-f853 cursor/opcpay-pass-checkout-f0d1
git checkout cursor/upstream-model-1214-f853
# or
git checkout cursor/opcpay-pass-checkout-f0d1
```

## CI / bots (2026-12-22 ~10:17 HKT)

- Head `cb783cc311aaace09c1016ca0a5e93865ef2084a`
- Checks: Bugbot success (no issues), Security Reviewer success, Approval Agent success
- Mergeable: clean. **Not merged. Not deployed.**

## Not done

Nothing merged. Nothing deployed. Live mapping, routing-proxy, and New API were only read.

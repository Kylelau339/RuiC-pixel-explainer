---
cursor:
  subagentId: "bc-5c9963b3-3580-5741-9b8c-1e68fbeae7da"
---

# Cost recheck of PR #48

PR [#48](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48) at `356f21b`, checked against `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/admin-review/cost-quota.md` and PR [#49](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/49) at `4373950`. Paths below are relative to the repository root at `356f21b`.

The earlier cost and quota findings are resolved. Run against live data, the 30-day figures match the review: customer credits 14.64, recognized revenue $6.67, paid liability $10.37, and the same reset times for all five accounts. The remaining blockers are all about working with #49.

## 1. Kimi clone channels are treated as separate accounts

#49 adds a `cd-kimi-<id>` clone for each source channel. #48 never reads that tag.

- `admin-console/src/upstream.js:168` seeds one account per channel. A console first started after #49 creates ten accounts and doubles the $70 monthly subscription cost.
- `admin-console/src/quota.js:47-71,80-85,115-214` keys usage, exhaustion, recovery, and calibration on the raw channel id. Kimi usage never reduces the source account's remaining quota, and a 402 on a clone is not applied to the source.
- `admin-console/src/upstream.js:201-227` prices an unlinked clone with the first account's unit cost, so Kimi traffic on Go channels 4–6 is costed at the Plus rate. `admin-console/src/upstream.js:240-251,281` and `admin-console/src/finance.js:163-164,279-282` report clones separately or leave them out of the account totals.
- `admin-console/src/app.js:258` counts ten channels on the overview.

Fix: derive a clone-to-source map from `channels.tag` in `admin-console/src/ledger.js` and use the source id for seeding, cost resolution, quota series and events, and account totals. Keep the raw id only where the channel's own model mapping is needed (`admin-console/src/usage.js:144-157`). Refuse to link an account to a clone, and migrate any clone accounts already seeded.

## 2. Channel operations act on only one half of the pair

- Disabling a source channel leaves its clone serving Kimi on the same upstream key (`admin-console/src/actions.js:55-60,225-231`).
- Deleting a source leaves an orphaned clone (`admin-console/src/actions.js:212-223`).
- A key change on the source reaches the clone only on the next reaper pass (`admin-console/src/actions.js:117-120`).
- The channel order dialog lists clones and gives each its own priority (`admin-console/public/assets/pages/upstream.js:283-290`, `admin-console/src/app.js:296-305`). The reaper then resets the clone and restarts `new-api`.
- Copying a clone, using one as a template, or editing its tag or synced fields breaks the pairing (`admin-console/src/actions.js:62-121,154-158,204-210`).
- New membership groups reach clones only after the reaper syncs and restarts `new-api` (`admin-console/src/membership.js:200-204`).

Fix: operate on the pair from the source channel. Disable, delete, rekey, regroup, and reorder both together, and keep clones out of the order, template, and account-link pickers. Enabling a clone on its own can remain available for a Kimi-only outage.

## 3. Kimi pricing has two owners

The default prices match, but the rules differ.

- #49 pins Kimi to the current DeepSeek peak price (`opcpay-sidecar/lib/pricing.js` `kimiModelRatio` and `modelPrices` on #49). #48 stores a fixed $0.15 / $0.003 / $0.60 (`admin-console/src/config.js:51`, `admin-console/src/models.js:83-101`).
- After an operator or campaign changes the peak ratio, the console shows the old Kimi price. `admin-console/public/assets/pages/pricing.js:32` also tells the operator that flat-priced models keep their price.
- If #48 has published Kimi itself, `admin-console/src/models.js:340-349` and #49's sidecar overwrite each other's `ModelRatio`.
- The forgone-revenue memo multiplies cache face by the group ratio, which halves Kimi's off-peak value (`admin-console/src/finance.js:180`, `admin-console/src/usage.js:190`).

Fix: let #49's sidecar own Kimi's ratios. Show Kimi's price from the sidecar's `models` entry or the current peak tier, stop writing Kimi ratios from the console, and compute forgone revenue from the logged `model_ratio`.

## 4. The cache-hit promo excludes Kimi

`admin-console/src/models.js:49,93` seeds Kimi with `cacheFree: false`, and `admin-console/README.md:37` documents that. #49 applies the promo to Kimi through `opcpay-sidecar/lib/site-config.js` `syncNewApiCacheRatio`. A Kimi model published by #48 would have its cache ratio reset to 0.02 every minute while the promo is on.

Fix: make Kimi follow the promo, migrate any stored Kimi preset that has `cacheFree: false`, and leave the live `CacheRatio` for Kimi to the sidecar.

## 5. The console's own Kimi rollout conflicts with #49

- `admin-console/src/models.js:186-208` attaches Kimi directly to source channels. #49's `enable-kimi-model.py --apply` then refuses to run, and the log scrub trigger that hides the upstream id is missing.
- `admin-console/src/models.js:61-75` adopts #49's Kimi only from `draft`. If the preset is in `testing` or `retired`, it is never adopted, and testing or publishing it from the console strips Kimi from the clones. A retired preset also keeps Kimi hidden at the gateway (`admin-console/src/models.js:180`).
- Deleting the draft preset (`admin-console/src/models.js:304-311`) prevents adoption later.

Fix: remove console-side testing and publishing for the Kimi preset and adopt `kimi-k3.2-flash` from any state once clones exist. Report Kimi on the source accounts.

## 6. The two deployments overwrite each other

`internal/routing-proxy/server.js` and `internal/routing-proxy/package.json` conflict. Both PRs' deploy steps replace the live proxy, the sidecar's `pricing.js`, and the reaper script (`admin-console/README.md:57`). Deploying #48's copies after #49 would drop Kimi's off-peak price compensation, the Kimi cache promo, clone syncing, and Kimi routing.

Fix: merge both into one proxy, sidecar, and reaper before either is deployed. In the merged proxy, route `kimi-k3.2-flash` through #49's Kimi handling even when the console's runtime config does not list it.

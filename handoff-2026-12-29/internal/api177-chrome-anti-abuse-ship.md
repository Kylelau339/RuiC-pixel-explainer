---
cursor:
  subagentId: "bc-bb2bdbdb-dccc-506a-a665-68373f8285d4"
---

# Ship: API-177 — Chrome extension anti-abuse (defensive)

Updated: 2026-11-27 (Asia/Taipei) · **COMPLETE** (sidecar **LIVE**; extension store **v0.6.3** with API-177 gates)

## Scope

Defensive hardening only — device-trial integrity, secure token storage, official host allowlist, content-script message validation, bind-session hardening. Prefs: no pasted API key; official CacheDeep host only. **Did not** invent attack PoCs. Bind/`?ext=1` flow preserved.

## Shared-file coordination (API-175–179)

| File | API-177 change | Sibling note |
|------|----------------|--------------|
| `background.js` | `importScripts("security.js")` + sender gates; sanitize prefs; strict `cdx_`; logout → `/unbind` | Kept API-178 `fetchExtWithSoftRetry` |
| `security.js` | **New** helper module | Own file — low conflict |
| `bind-content.js` | Official-host + token shape checks | Preserved OD toast styling (API-175) |
| `options.js` / `options.html` | No key paste; wipe legacy sync keys | Was dead key UX |
| `manifest.json` | host_permissions already official-only | Version co-owned; now **0.6.3** |
| Sidecar `ext-trial.js` / `ext-bind.js` / `server.js` | soft_fp claim cap; bind rate limits; Origin guard; stream CORS | Deployed |

Conflict artifact left in place (sibling merge tool):  
`internal/chrome-selection-ai/background.2026-11-27T14-04-37-703Z.khcr90.conflict.js` — current `background.js` retains API-177+178.

## Shipped

### Extension (`internal/chrome-selection-ai/`)

- Privileged message allowlists (`cdAllowBindSender` / `cdAllowExtensionUi`)
- Prefs patch sanitize (blocks apiKey/endpoint/model)
- Stream port rejected from page content scripts
- Options: no API Key / Endpoint fields
- Bind bridge: HTTPS official host only; no `postMessage` bridge

### Sidecar (VPS LIVE)

| Item | Value |
|------|-------|
| Host | `root@83.229.125.201` |
| Overlay | `/opt/cachedeep/opcpay-sidecar/{server.js,lib/ext-trial.js,lib/ext-bind.js}` |
| Rebuild | `docker compose build` + `up -d --force-recreate` |
| Backup | `/opt/cachedeep/backups/api177-20261127T140901Z/` |
| Marker | `/opt/cachedeep/config/API177-CHROME-ANTI-ABUSE.txt` |
| Health | `anti_abuse: "api177"`, `claims_per_soft_fp_day: 2`, bind caps 8/20 |

### Docs / media

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/chrome-anti-abuse.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/api177-checklist.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/api177-options-no-key.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/api177-smoke.json`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/_api177-proof.html`

## Live smoke

| Check | Result |
|-------|--------|
| `GET /api/ext/health` | `anti_abuse=api177` + caps |
| Bind + evil Origin | **403** `ext_origin_forbidden` |
| Bind + official Origin, no session | **401** `missing_session` (flow OK) |
| Invalid device_id claim | `invalid_device_id` |
| Local soft_fp 3rd claim | `fp_claim_rate_limited` |
| Container health | **healthy** |

## Kyle load

1. Reload unpacked extension from `internal/chrome-selection-ai/` (manifest ≥ 0.6.2).
2. Confirm options / popup still have **no** API Key paste.
3. Trial 划词 → exhaust → `console/?ext=1` bind still works.
4. Sidecar already live — no FE overlay required for this task.

## Out of scope

- Chrome Web Store publish
- Claiming farms are impossible
- Offensive PoCs / exploit writeups
- GitHub PR on `RuiC-pixel-explainer` (extension lives in Project store, not that repo)

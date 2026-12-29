# Anti-abuse — Chrome DeepSelect extension

Updated: 2026-11-28 (Asia/Taipei) · **LIVE sidecar (API-219 trial caps)** · extension **v0.6.3** (anti-abuse since 0.6.2; API-177 gates)

Defensive hardening only for the Chrome MV3 划词助手 + `/api/ext*` sidecar. No pasted API Key in UX; official CacheDeep host only; bind flow preserved (`?ext=1` → opaque `cdx_` → account Deep).

## Model (unchanged)

| Piece | Value | Notes |
|-------|-------|-------|
| Device trial | **1 Deep / install (display device_id)** | Ledger still keyed for peek, but **abuse identity = trusted IP + server soft-fp** (API-219). `device_id` cannot mint infinite trials. Upstream key **only** in `/opt/cachedeep/secrets/ext-trial.env` |
| Account path | opaque `cdx_…` bind token | sk for New API token `CacheDeep-Extension` stored server-side in `ext-binds.json` (chmod 600) |
| Official API | `https://api.cachedeep.com/v1` | Hardcoded in SW; not user-editable |
| Official web | `https://cachedeep.com` (+ www) | Bind content script + host_permissions |
| Public model | `deepseek-v4.1-flash` | Eco remains internal routing only |

Prefs lock: no pasted API key, no editable Endpoint — after trial → console login + bind/session.

## Findings → hardenings (API-177)

| Surface | Pre | Ship |
|---------|-----|------|
| **Scrapable trial key** | Already server-only (API-125) | Kept. Health still reports `upstream_configured` without revealing key |
| **Device trial farming** | IP claim 5/day; chat caps | Soft fingerprint claim cap **2 / soft_fp / UTC day** (`CD_EXT_CLAIMS_PER_SOFT_FP_DAY`) → `fp_claim_rate_limited` |
| **device_id infinite trial (P0 #6)** | Client-chosen `device_id` minted new ledger; soft_fp optional | **API-219:** always-on server soft-fp + IP day cap; `fp_owners` reuses grant; login/bind → `prefer_account` (no anonymous mint) |
| **Bind / session theft via messages** | Any content-script sender could call `CD_SAVE_BIND` / `CD_GET_DEVICE_ID` / logout / chat | SW gates: bind+deviceId → official CacheDeep tab or extension UI; logout/chat/notes/open* → extension UI only; stream port extension UI only |
| **Prefs / key injection** | Legacy options.js could save `apiKey`/`endpoint` | Options page has **no** key fields; `cdSanitizePrefsPatch` drops dangerous keys; SW strips sync `apiKey`/`endpoint`/`model` |
| **Bind token shape** | `startsWith("cdx_")` only | Shared `^cdx_[A-Za-z0-9_-]{24,128}$` (ext + server) |
| **Bind CSRF / cross-origin** | CORS allowlist existed; bind did not require official Origin | `requireExtOfficialWebOrigin` on `POST /api/ext/bind` → `403 ext_origin_forbidden` |
| **Bind mint abuse** | Unlimited re-bind rotated tokens | Cap **8 / user / day**, **20 / IP / day**; prior bind sk scrubbed on rotate |
| **Logout leaves server bind live** | Local clear only | Best-effort `POST /api/ext/unbind` with prior token |
| **Stream ACAO `*`** | Wildcard on SSE | Uses same CORS allowlist as pay routes |
| **postMessage bridge** | None | Explicitly not added in `bind-content.js` |

Honest residual: Chrome cannot stop determined farms (fresh profiles / VMs). Goal is raise the bar — no shared scrapable key, bind spend to opaque device + IP/fp soft caps, and keep session messages on official surfaces.

## Extension checklist (defensive)

- [x] `host_permissions` only `api.cachedeep.com` + `cachedeep.com` (+ www)
- [x] No API Key / Endpoint inputs in popup or options
- [x] Trial chat never embeds upstream key in the package
- [x] `security.js` sender allowlists for privileged messages
- [x] Prefs sanitize (no apiKey/endpoint/model/bindToken via `CD_SET_PREFS`)
- [x] Bind only from official HTTPS host content script
- [x] Strict `cdx_` validation before persist
- [x] Logout clears local + best-effort server revoke
- [x] Chat stream port rejected from page content scripts
- [x] No `externally_connectable` / no page `postMessage` → runtime bridge

## Sidecar checklist

- [x] Device id validated; hashed at rest with `CD_EXT_DEVICE_SALT`
- [x] IP + soft_fp claim caps; device/IP chat caps
- [x] Bind requires console Bearer; Origin/Referer official when present
- [x] Bind response never includes `sk-` / `api_key`
- [x] Health advertises `anti_abuse: "api219"` (+ caps when exposed)
- [x] API-219: same IP × 10 device_ids → 429 after 5; soft_fp always enforced

## Live config / marker

Health: `https://cachedeep.com/api/ext/health` → `anti_abuse: "api219"`.

Marker: `/opt/cachedeep/config/API219-EXT-TRIAL-ANTI-ABUSE.txt`  
Ship: `internal/api219-ext-trial-anti-abuse-ship.md`

Optional env (defaults shown):

```env
CD_EXT_CLAIMS_PER_IP_DAY=5
CD_EXT_CLAIMS_PER_SOFT_FP_DAY=2
CD_EXT_CHATS_PER_DEVICE_DAY=40
CD_EXT_CHATS_PER_IP_DAY=60
CD_EXT_BINDS_PER_USER_DAY=8
CD_EXT_BINDS_PER_IP_DAY=20
```

Marker: `/opt/cachedeep/config/API177-CHROME-ANTI-ABUSE.txt`  
Backup: `/opt/cachedeep/backups/api177-20261127T140901Z/`

## Smoke (2026-11-27 Asia/Taipei)

| Check | Result |
|-------|--------|
| Health | `anti_abuse=api177`, caps present |
| `POST /bind` + `Origin: https://evil.example` | **403** `ext_origin_forbidden` |
| `POST /bind` + `Origin: https://cachedeep.com` (no session) | **401** `missing_session` (bind path intact) |
| `POST /trial/claim` short device_id | `invalid_device_id` |
| Local soft_fp 3rd claim | `fp_claim_rate_limited` |
| Options UI | No API Key field (screenshot) |

Evidence: `media/extension/api177-smoke.json`, `media/extension/api177-checklist.png`, `media/extension/api177-options-no-key.png`.  
Ship: `internal/api177-chrome-anti-abuse-ship.md`.

## Load / bind (unchanged UX)

1. Load unpacked: `internal/chrome-selection-ai/` (v0.6.3+) or flat zip root.
2. Trial 划词 without key → server ledger.
3. Exhausted → popup「前往控制台登录」→ `https://cachedeep.com/console/?ext=1`.
4. After login, bind content script mints `cdx_` → popup shows account Deep.
5. Do **not** paste sk- / change Endpoint.

## Out of scope / residual

- Determined multi-VM farming (soft caps only).
- Access JWT still in console `localStorage` (≤15m) — owned by API-166 auth surface.
- Chrome Web Store publish.
- Sibling UX work (API-175/176/178/179) — coordinated on shared extension files; do not regress stream retry or OD paper tokens.

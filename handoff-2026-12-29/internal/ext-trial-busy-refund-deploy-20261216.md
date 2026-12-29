---
cursor:
  subagentId: "bc-1032b046-6e9c-5f78-b370-88365d615929"
---

# PR #44 ext-trial busy/refund — Live deploy + 401 diagnosis (2026-12-16)

PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/44 (`f067c1a`, not merged). Deployed ~11:58 Asia/Taipei.

## Deploy
- Diff first: LIVE `server.js` and `lib/ext-trial.js` were byte-identical to `302941f` (my #43 deploy), so the PR diff applied cleanly as a **patch** (`patch` of only the imports + `/trial/chat` hunks; result == PR `server.js`). `package.json` differs on LIVE (has deps) — **not touched**; `ext-trial.test.mjs` not shipped.
- Overlaid: `lib/ext-trial.js`, new `lib/ext-trial-stream.js`, patched `server.js`. `node --check` OK.
- Backup: `/opt/cachedeep/backups/api255-20261216T035819Z/` (server.js, lib/ext-trial.js). Marker `/opt/cachedeep/config/API255-EXT-TRIAL-BUSY-REFUND.txt`.
- `docker compose up -d --build` → healthy; new code confirmed inside container.
- `assert-admin-detectors-route.sh` **OK**; `/api/admin/detectors` **200**.

## Why upstream returns 401 Invalid token
- `/opt/cachedeep/secrets/ext-trial.env`: `CD_EXT_TRIAL_KEY` present, len 48 (also in container env). `CD_ROUTING_PROXY_URL` set (`http://cachedeep-routing:8788`), `CD_NEWAPI_BASE` set (`http://new-api:3000`).
- New API DB (read-only copy): the key matches token **id 48 `ext-trial-pool-v2`**, user 3 (kylelau339, role 100). status=1, remain_quota 9,853,953, unlimited=0, no model limits, expired=-1 — **but `deleted_at = 2026-11-28 09:22:47 +08:00`**. Soft-deleted token => New API rejects as Invalid token. Quota/model access are fine; deletion is the whole cause.
- Channels 1,2,4,5,6 enabled and serve `deepseek-v4.1-flash`.

## Not minted (deliberate)
No doc/script shows how `ext-trial-pool-v2` was created (only `/api/ext/bind` mints other tokens, with a user session). Per instructions I did not invent a mint path. **Kyle must:** in New API (SSH tunnel `127.0.0.1:3001`) create a fresh token for user 3 named e.g. `ext-trial-pool-v3` (no model limit or deepseek-v4.1-flash, generous remain_quota), put it in `/opt/cachedeep/secrets/ext-trial.env` as `CD_EXT_TRIAL_KEY`, then `cd /opt/cachedeep/opcpay-sidecar && docker compose up -d` (env_file reload; recreate). Or tell me and I'll do it via the admin API.

## Probe (fresh random device id, public URL)
- `POST /api/ext/trial/claim` → claimed, 50000 quota (1 Deep).
- `POST /api/ext/trial/chat` `stream:true` → **HTTP 503**, `Retry-After: 5`, `error.code=upstream_busy`, `retryable:true`, `need_login:false` (no paywall).
- `POST /api/ext/trial/status` after → remaining 50000/50000, used 0, request_count 0 — **quota not reduced**.
- Real streamed answer not proven (key still deleted).

## Update 2026-12-16 ~12:05 Asia/Taipei — redeploy PR #44 head `549f6ac` (Bugbot fixes)
- Live was byte-identical to `f067c1a`, so the `f067c1a→549f6ac` diff was applied as-is: `lib/ext-trial.js`, `lib/ext-trial-stream.js` overlaid; `server.js` patched (only the `/trial/chat` stream block + `refundTrialCharge` import; result == PR head). `package.json`, test file untouched; smoke script not needed on Live.
- Backup `/opt/cachedeep/backups/api257-20261216T040512Z/`; marker `/opt/cachedeep/config/API257-EXT-TRIAL-549F6AC.txt`. `docker compose up -d --build` → healthy; `assert-admin-detectors-route.sh` OK; detectors 200.
- Re-probe (fresh device, trial token v3): disconnect at 0.25s before first chunk → quota stayed 50000/0 used; stream success → 200 SSE, 21 data chunks + `[DONE]`, content `pong`, quota 49500; empty-messages 400 → unchanged 49500. Caveat: the 0.25s abort may land before the pre-deduct, so it shows "no net charge" rather than strictly proving the refund path (unit tests in the PR cover that).

## Update 2026-12-16 ~13:30 Asia/Taipei — redeploy merged main (PR #44 merge `e5f0c1a`, content 8a18216)
- Live was byte-identical to `549f6ac` for server.js / ext-trial.js; ext-trial-stream.js already equal to main. Applied `549f6ac→main` diff: `lib/ext-trial.js` overlaid; `server.js` patched (only the `/trial/chat` block: client-abort signal hoisted before `trialChat`, destroyed-socket refund). Patched file == main `server.js`. package.json/tests untouched.
- Backup `/opt/cachedeep/backups/api258-20261216T052950Z/`; marker `/opt/cachedeep/config/API258-EXT-TRIAL-MAIN-E5F0C1A.txt`. `docker compose up -d --build` → healthy; `assert-admin-detectors-route.sh` OK; detectors 200.
- Probe (fresh device, ledger read-only from `ext-devices.json`):
  - Client abort at 1.0s (after charge): charge `req_…` 500 `refunded=true`, quota back to 50000/0 used; **IP daily chat counter went 0→1 and stayed** (counters not restored).
  - Stream success: 200 SSE, 31 chunks + `[DONE]`, content `pong`; quota 49500/500 used, charge `refunded=false`.
  - Empty messages 400: quota and counters unchanged.

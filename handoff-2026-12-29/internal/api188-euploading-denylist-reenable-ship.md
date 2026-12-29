---
cursor:
  subagentId: "bc-08ca641b-c9b2-5aad-bc36-d0e1b4581e92"
---

# Ship: API-188 — re-enable `@euploading.com` denylist

Updated: 2026-12-05 (Asia/Taipei) · **LIVE**

## Kyle

「ban all @euploading.com sign up」— reverse prior「no need block」revert.

## Done

1. **Audit** — 3 new `@euploading.com` since last contain: uids **186** `zephyrx@…`, **187** `cdprobe6551@…`, **188** `cdprobe3388@…` (created ~22:26–22:48 Asia/Taipei). Old 75/91–103 **absent** from DB.
2. **Contain** — all 3 `status=2`, `quota=0`; 7 tokens disabled. Backup `…/backups/api188-euploading-reenable-20261205-153307/`. Non-euploading untouched.
3. **Denylist LIVE** — surgical gates on live `server.js` (no whole-file clobber); config `enabled: true`; module kill-switch on.
4. **Smoke**
   - `POST /api/auth/send-verification` `newfarm@euploading.com` → **403** `disposable_email_blocked`
   - `x+y@EUPLOADING.COM` → **403** same
   - `ok.user@gmail.com` → **400** `missing_captcha`
   - Public `https://cachedeep.com/...` `alias+z@euploading.com` → **403**

## Overlay

| Piece | Path |
|-------|------|
| Config | `/opt/cachedeep/config/disposable-email-domains.json` (`enabled: true`) |
| Module | `/opt/cachedeep/opcpay-sidecar/lib/disposable-email.js` |
| Server | surgical auth gates only |
| Bak | `/opt/cachedeep/backups/api188-denylist-reenable-20261205-153435/` |
| Stamp | `/opt/cachedeep/config/API188-EUPLOADING-FARM.txt` |

Store: `docs/euploading-signup-farm.md` · `docs/anti-abuse-signup.md` · `internal/opcpay-sidecar/*`

## Bugbot follow-up (register bypass)

Stock `POST /api/user/register` previously hit New API (`:3001`) and skipped sidecar denylist.

| Fix | Detail |
|-----|--------|
| Caddy `cachedeep.com` | `handle /api/user/register*` → sidecar `:8790` (before `@newapi`) |
| Caddy `api.cachedeep.com` | `403` → use `/api/auth/register` |
| Sidecar | denylist → `disposable_email_blocked`; else `use_auth_register` |

LIVE smoke: euploading stock register → **403** disposable; gmail stock → **403** use_auth_register.

### Bugbot follow-up (register gate 500)

Invalid JSON / `null` body on `/api/user/register` previously surfaced as **500**.

| Fix | Detail |
|-----|--------|
| Body | `(await readJson(req)) \|\| {}` |
| Catch | `e.status \|\| 500` (invalid JSON → **400**) |

LIVE: bad JSON → **400** `invalid JSON`; `null` → **403** `use_auth_register`.

## PR

[#35](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/35) · `cursor/euploading-denylist-reenable-1e92` @ `63cd3ae` (do not merge unless Kyle asks).

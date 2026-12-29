---
cursor:
  subagentId: "bc-96d71b82-087d-5de9-82bf-d6921ebafb37"
---

# Real auth — drop demo login (ship)

## Done

1. **Resend** — `cachedeep.com` domain **verified** (region ap-northeast-1). From set to `CacheDeep <noreply@cachedeep.com>` in `/opt/cachedeep/secrets/resend.env`. Verification send API returned success.
2. **New API** — `register_enabled` + `password_register_enabled` true; `EmailVerificationEnabled` true; `EmailProvider=resend` + SMTP fallback wired via SQLite options (no secrets printed). `ServerAddress=https://api.cachedeep.com`, `SystemName=CacheDeep`. CORS for console origins via Caddy; same-origin `/api/*` proxy on `cachedeep.com`.
3. **Console** — `volt/console-api.js` + `console-app.js` talk to live New API (register → verify code → login → self/tokens/balance). Deep formatters kept (`currency.js`). Demo login / `?demo=1` / mock OTP hints removed.
4. **OPCPay** — session accepts New API numeric `user_id` → `cd_uid_<id>` (`resolvePayUserId`); sidecar rebuilt.
5. **Deploy** — frontend files on `/opt/cachedeep/frontend`; screenshots under `media/frontend/real-auth-*.png`.

## Smoke

- Register (`cdsmoke4227`) → login → create token → reveal key — OK (email verification temporarily off for API-only smoke, then re-enabled).
- Pay session `{ user_id: "2" }` → `cd_uid_2` — OK.
- Live email path: `GET /api/verification?email=` succeeds when verification enabled (inbox delivery assumed via verified Resend domain).

## Blockers / Kyle actions

1. **New API root wizard still incomplete** (`setup: false`, `root_init: false`). **No root password file** under `/opt/cachedeep/secrets/`. Needs Kyle to open `https://api.cachedeep.com` and set admin username/password (`confirmPassword` field). Until then: no admin option UI, no channels/ratios config via admin.
2. **Turnstile widget domains** still `localhost` / `volt-api-tan.vercel.app` only — **not** `cachedeep.com`. New API `turnstile_check` left **false**. Console skips captcha gate while API does not require Turnstile. Add `cachedeep.com` (+ `www`) in Cloudflare Turnstile dashboard before enabling server-side Turnstile.
3. **No git PR** — workspace is Project store + VPS only (no application git repo in this run).

## Paths touched (store)

- `internal/frontend-template/volt/console-api.js` (new)
- `internal/frontend-template/volt/console-app.js`
- `internal/frontend-template/volt/console-auth.js`
- `internal/frontend-template/volt/console-payments.js`
- `internal/frontend-template/volt/dictionaries.js`
- `internal/frontend-template/console.html`
- `internal/opcpay-sidecar/server.js`, `lib/session.js`
- `internal/caddy-Caddyfile.prod` (mirror)
- `docs/vps-live.md`
- `media/frontend/real-auth-login.png`, `real-auth-signup.png`, `real-auth-dash.png`

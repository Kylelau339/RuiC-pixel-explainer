---
cursor:
  subagentId: "bc-015d3f33-785e-5091-bc3a-75b6f2a80dbb"
---

# Turnstile + email verify — worker report

## Outcome

Real Turnstile widgets on login/signup/forgot; Resend OTP path with mock fallback; docs + local screenshots. Plan file not edited.

## Secret bind status (names only)

| Name | Status |
|------|--------|
| `TURNSTILE_SITEKEY` | Public sitekey in FE + docs; **Kyle must paste** into Cursor Secrets / Vercel env |
| `TURNSTILE_SECRET_KEY` | One-time file `internal/turnstile-cachedeep-keys-once.md` — **Kyle paste then delete**; never in FE |
| `RESEND_API_KEY` | Unset — **Kyle paste** from Resend dashboard |
| `RESEND_FROM` | Optional |

`cursor-cloud-bind-app-secrets` for `project_dir=internal/frontend-template` **refused** (this run has no GitHub/Origin repository). Vercel `volt-api` env list was empty at check time.

## Screenshots

- `/cursor/stores/self/media/frontend/auth-turnstile-login.png`
- `/cursor/stores/self/media/frontend/auth-turnstile-signup.png`
- `/cursor/stores/self/media/frontend/auth-turnstile-forgot.png`

(Extra webp copies under `/cursor/stores/self/media/*-turnstile-stub.webp` — ignore; PNGs are canonical.)

## Vercel

Not redeployed (optional; secrets not pasted yet). Production still `volt-api-tan.vercel.app`. Redeploy after Kyle sets env.

## Kyle must paste

1. Cursor Secrets + Vercel `volt-api` → `TURNSTILE_SITEKEY`, `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY` (+ optional `RESEND_FROM`)
2. Delete `internal/turnstile-cachedeep-keys-once.md` after paste
3. Redeploy volt-api

## Files changed (this worker + aligned with sibling wire)

- `/cursor/stores/self/docs/auth-mail-preference.md`
- `/cursor/stores/self/preferences.md`
- `/cursor/stores/self/internal/auth/captcha.js`
- `/cursor/stores/self/internal/auth/resend.js`
- `/cursor/stores/self/internal/auth/README.md`
- `/cursor/stores/self/internal/frontend-template/package.json`
- `/cursor/stores/self/internal/frontend-template/api/_lib/captcha.js`
- `/cursor/stores/self/internal/frontend-template/api/_lib/resend.js`
- `/cursor/stores/self/internal/frontend-template/api/auth/config.js`
- `/cursor/stores/self/internal/frontend-template/api/auth/verify-turnstile.js`
- `/cursor/stores/self/internal/frontend-template/api/auth/send-code.js`
- `/cursor/stores/self/internal/frontend-template/volt/console-auth.js`
- `/cursor/stores/self/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/self/internal/frontend-template/volt/console.css`
- `/cursor/stores/self/internal/frontend-template/console.html`

Cross-link: sibling ship notes `/cursor/stores/self/internal/turnstile-auth-wire-ship.md`

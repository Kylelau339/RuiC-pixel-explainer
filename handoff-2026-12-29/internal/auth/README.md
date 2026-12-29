# CacheDeep auth scaffolds

| Module | Role |
|--------|------|
| `resend.js` | Verify-email + forgot-password via Resend (`RESEND_API_KEY`; mock if missing; OTP only returned when mock) |
| `captcha.js` | Cloudflare Turnstile verify + rate-limit stub (`TURNSTILE_*`; mock if secret missing) |

Browser UI: `internal/frontend-template/volt/console-auth.js` + `console.html`.

Vercel API (same logic): `internal/frontend-template/api/auth/*` + `api/_lib/*`.

**Public sitekey (FE default):** `0x4AAAAAAGBxLHsjdGZxpRTP` (CacheDeep console widget).

Env (Kyle pastes; never invent values):

- `RESEND_API_KEY`
- `RESEND_FROM`
- `TURNSTILE_SITEKEY`
- `TURNSTILE_SECRET_KEY`

Dashboard / paste steps: `docs/auth-mail-preference.md`.  
One-time secret file (delete after paste): `internal/turnstile-cachedeep-keys-once.md`.

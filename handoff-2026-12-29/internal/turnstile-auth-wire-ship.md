---
cursor:
  subagentId: "bc-970f5247-e28b-596e-ac11-b2588ef2a158"
---

# Turnstile + Resend auth wire — ship notes

## Done

| Todo | Result |
|------|--------|
| mcp-create-widget | Already done — widget **CacheDeep console**, sitekey `0x4AAAAAAGBxLHsjdGZxpRTP` |
| bind-turnstile-secrets | Paste steps in `docs/auth-mail-preference.md`; FE defaults to public sitekey |
| wire-turnstile-widgets | Real `api.js` managed widgets on login/signup/forgot; token → `verifyTurnstile` (mock only if secret missing) |
| email-code-resend | `sendAuthMail` → `/api/auth/send-code` + Resend; mock OTP hint hidden when not mock |
| auth-proof | Docs + `media/frontend/auth-turnstile-*.png` (real Cloudflare widget on localhost) |

## Sitekey used (public)

`0x4AAAAAAGBxLHsjdGZxpRTP`

Domains: localhost, 127.0.0.1, volt-api-tan.vercel.app

## Files touched

- `/cursor/stores/self/docs/auth-mail-preference.md`
- `/cursor/stores/self/internal/auth/captcha.js`
- `/cursor/stores/self/internal/auth/README.md`
- `/cursor/stores/self/internal/frontend-template/api/_lib/captcha.js`
- `/cursor/stores/self/internal/frontend-template/api/auth/send-code.js` (resend_verify skip)
- `/cursor/stores/self/internal/frontend-template/volt/console-auth.js`
- `/cursor/stores/self/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/self/media/frontend/auth-turnstile-login.png`
- `/cursor/stores/self/media/frontend/auth-turnstile-signup.png`
- `/cursor/stores/self/media/frontend/auth-turnstile-forgot.png`

Plan file **not** edited.

## Kyle must do (secrets)

1. Paste values into Cursor Secrets (+ Vercel `volt-api` env):
   - `TURNSTILE_SITEKEY` = sitekey above
   - `TURNSTILE_SECRET_KEY` = from `internal/turnstile-cachedeep-keys-once.md` (do not paste in chat)
   - `RESEND_API_KEY` (+ optional `RESEND_FROM`)
2. Delete `internal/turnstile-cachedeep-keys-once.md` after paste.
3. Redeploy `volt-api` after env save (optional production refresh — local proof already done).

## Notes

- No GitHub repo linked to this Project run → no PR branch.
- `bind-app-secrets` refused (run has no repository); names already declared earlier per task notes.
- Secret value never written to frontend or this report.

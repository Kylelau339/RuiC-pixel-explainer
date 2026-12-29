---
cursor:
  subagentId: "bc-5e422297-99bb-5657-bd5a-17100b2cc0b2"
---

# API-81 — Secure Account settings (username locked)

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Todos

| id | status |
|----|--------|
| settings-ui | completed |
| password-api | completed |
| email-otp | completed |
| deploy-smoke | completed |

## Live

| Item | Value |
|------|-------|
| FE stamp | `frontend-next-20261117-022147-api81b` → `/opt/cachedeep/frontend-live` |
| Sidecar | `cachedeep-opcpay` rebuilt (email-change OTP + Resend helper) |
| Caddy | `/api/verify*` → New API; CORS allows `X-Security-Proof` |
| Console | https://cachedeep.com/console/#settings |

## Contract note (password)

Live New API (`calciumion/new-api:latest`) requires step-up:

1. `POST /api/verify` `{ method:"password", password:<current>, scope:"account.password.change" }` → `proof_token`
2. `PUT /api/user/self` + `X-Security-Proof` + `{ original_password, password }`

Verified on VPS (wrong original → `SECURITY_VERIFICATION_FAILED` / invalid proof; correct path rotates `access_token`).

## Email change

- `POST /api/auth/email-change/request` — Bearer session → OTP to **new** email (Resend; mock echoes code only when key unset)
- `POST /api/auth/email-change/confirm` — consume OTP → `updateUserFields` with identity check; notify old mailbox after success

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/settings-secure-profile.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/settings-secure-password.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/settings-secure-email-otp.png`

## Docs

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/account-settings.md`
- Note in `docs/auth-mail-preference.md`

## Source touched

- `internal/frontend-template/console.html` + `volt/{console-app,console-api,console-auth,console.css}`
- `internal/opcpay-sidecar/server.js` + `lib/{email-change,resend-mail}.js`
- `internal/caddy-Caddyfile.prod`
- Synced → `internal/cachedeep-web/public/`

## Ops lesson

Full FE stamp (API-77); do not partial-deploy `volt/`.

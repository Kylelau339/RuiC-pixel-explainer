---
name: Account settings security
overview: "Rebuild console Account settings: lock username, secure password change (old + confirm + strength), email change with OTP verification; stop the fake single-field save."
todos:
  - id: settings-ui
    content: "Redesign settings: readonly username/email; password + email-change sections"
    status: pending
  - id: password-api
    content: Wire New API self password change (original + new + confirm + strength)
    status: pending
  - id: email-otp
    content: Sidecar OTP for email change; update New API email after verify
    status: pending
  - id: deploy-smoke
    content: Full FE+sidecar deploy; smoke screenshots
    status: pending
isProject: false
---

# Secure Account settings (username locked)

## Decision
**Username locked** (Kyle). Show as read-only; no rename flow.

## Current gap
[`console.html`](/cursor/stores/self/internal/frontend-template/console.html) settings: editable username + single「新密碼（留空不改）」+ save. Handler in [`console-app.js`](/cursor/stores/self/internal/frontend-template/volt/console-app.js) only mirrors display name locally and tells users to use forgot-password — not a real secure change UX. Email input is already readonly.「刪除帳號」today only clears the browser session / logout.

## Target UX (formal zh)
Three blocks under 帳號設定:

1. **基本資料** — Email (read-only display) + Username (read-only, locked). CTA「更換 Email」opens change flow (not inline free edit).
2. **變更密碼** — Current password; new password; confirm new password; live strength meter (length ≥8, upper/lower/digit/symbol hints). Submit only when match + strength OK. No「留空不改」on a shared form.
3. **危險操作** — Keep logout/session clear; relabel honestly if true server delete is not available (e.g.「登出並清除本機工作階段」). True account wipe = Later / out of scope unless New API supports it cleanly.

## Backend
- **Password:** User Bearer → New API self update with `original_password` + `password` (confirm client-side). Add thin helper in [`console-api.js`](/cursor/stores/self/internal/frontend-template/volt/console-api.js); verify against live New API contract on VPS.
- **Email change:** Sidecar OTP (reuse Resend / existing `/api/auth` cooldown patterns in [`opcpay-sidecar`](/cursor/stores/self/internal/opcpay-sidecar/)):
  1. Authenticated request: new email + captcha if required.
  2. Send 6-char code to **new** email (and optionally notify old).
  3. Confirm code → update New API user email (user self PUT or admin `updateUserFields` with session identity check — prefer user self if supported).
- Reuse OTP cooldown prefs (`CD_OTP_COOLDOWN_SEC`). Never log secrets.

## Frontend
- Rewrite settings markup in `console.html` + CSS in `console.css`; wire in `console-app.js`.
- Sync template → `internal/cachedeep-web/public/volt/` (+ pages).
- Password strength UI: small meter, formal zh messages.
- Full FE + sidecar deploy (no partial volt/).

## Out of scope
Username change; true irreversible account deletion; Admin user edit changes.

## Verify
Screenshots `/cursor/stores/self/media/console/settings-secure-*.png`: locked username, password form with strength, email change OTP step. Doc note in [`docs/auth-mail-preference.md`](/cursor/stores/self/docs/auth-mail-preference.md) or short `docs/account-settings.md`.

# Console Account settings

Updated: 2026-11-17 (API-81)

Secure Account settings on `https://cachedeep.com/console/#settings` (username **locked**).

## UX（書面語）

1. **基本資料** — Email / 使用者名稱唯讀；「更換 Email」走 OTP。
2. **變更密碼** — 目前密碼 + 新密碼 + 確認；強度 ≥8（字母+數字；建議大小寫與符號）。
3. **危險操作** — 「登出並清除本機工作階段」（非伺服器刪除帳號）。

## APIs

| Flow | Call |
|------|------|
| Password | `POST /api/verify` `{ method:"password", password, scope:"account.password.change" }` → `proof_token` |
| | `PUT /api/user/self` + header `X-Security-Proof` body `{ original_password, password }` |
| Email request | `POST /api/auth/email-change/request` `{ email }` (Bearer + `New-Api-User`) → OTP to **new** mailbox |
| Email confirm | `POST /api/auth/email-change/confirm` `{ email, code }` → admin `updateUserFields` after session identity check |

Caddy same-origin: `/api/verify*` → New API；`/api/auth*` → opcpay-sidecar.

## Ops

- FE stamp: see ship note `internal/api81-account-settings-ship.md`
- Secrets: never log OTP / tokens / Resend key
- Related: [`auth-mail-preference.md`](./auth-mail-preference.md)

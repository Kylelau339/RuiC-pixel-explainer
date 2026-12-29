---
cursor:
  subagentId: "bc-ddfc7fea-12b7-5248-bc81-2976b15b082e"
---

# Admin console owner password reset

Date: 2026-12-29 Asia/Taipei. Host `83.229.125.201`. No password or TOTP seed is recorded here.

## Result

- SSH with the existing deploy key succeeded. Password SSH was not enabled.
- Owner `kyle` password was reset. Login with the new password succeeded. A login without a TOTP code returned `totp_required`, so two-factor login is still required.
- TOTP is unchanged. The shell command `bin/operator.js reset` always clears TOTP, so the password was updated through the console auth path that keeps the existing seed.
- The new password is only in `/root/cachedeep-admin-owner-setup.txt` (mode 600, owner root), together with the username and the current TOTP seed.

## Signed-in password change

Already present on the live console. No code change and no deploy.

- UI: `https://admin.cachedeep.com/admin/` → 設定與審計 → 我的帳號 → 更改密碼. The dialog asks for the current password and the new password (at least 12 characters).
- API: `POST /admin/api/me/password`. Requires a signed-in session. The session itself requires the owner password and TOTP at login. The change checks the current password and then signs out other sessions.
- Live asset `https://admin.cachedeep.com/admin/assets/pages/settings.js` contains the 更改密碼 control.

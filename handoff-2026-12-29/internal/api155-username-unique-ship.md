---
cursor:
  subagentId: "bc-87aba2d1-e47e-5e11-a18b-3953184dca0e"
---

# Ship: API-155 — Signup username uniqueness check

Updated: 2026-11-26 (Asia/Hong_Kong) · **LIVE**

## Root cause

Registration `#signupUser` had format validation only. No New API public user-check endpoint; no sidecar probe; no debounce UI. Users discovered collisions only at final register.

## Fix

| Layer | Change |
|-------|--------|
| Sidecar | `GET\|POST /api/auth/check-username` → admin `searchUsers` exact match → `{ available, reason }` only (no other user fields) |
| Helper | `usernameExists()` in `lib/newapi.js` |
| FE | Debounced check (~450ms) on `#signupUser` → `#signupUserStatus`; 書面語 繁/简/EN; submit blocks when `taken` |
| Cache | Assets `?v=api155-02` (CF edge had stale `api155-01` importing old i18n) |

## Copy

| Locale | Taken | Available |
|--------|-------|-----------|
| zh-Hant | 此使用者名稱已被使用 | 此使用者名稱可以使用 |
| zh-Hans | 此用户名已被使用 | 此用户名可以使用 |
| en | Username is already taken | Username is available |

## Live proof

| Call | Result |
|------|--------|
| `GET /api/auth/check-username?username=kylelau339` | `available:false, reason:taken` |
| `…?username=api155freeuser` | `available:true` |
| `…?username=ab` | `available:false, reason:invalid` |

Screenshots: `media/console/api155-username-taken.png`, `api155-username-available.png`, `api155-username-taken-en.png`, idle + webm.

## Deploy

- Backup: `/opt/cachedeep/backups/api155-156-pre-20261126-031613.tgz`
- Overlay FE on `frontend-live` (symlink unchanged); sidecar rebuilt `cachedeep-opcpay`
- Stamp: `API155-USERNAME-UNIQUE.txt`

---
cursor:
  subagentId: "bc-b8db1b18-a99b-56ca-9ff7-586dce863ace"
---

# Ship: API-163 — Signup OTP pending wipe (follow-up to API-159)

Updated: 2026-11-27 (Asia/Taipei) · **LIVE** · parent **API-159**

## Symptom (清清)

At email OTP step, after entering the code, UI claimed earlier form fields were empty / 「找不到待驗證註冊資料，請重新註冊」and forced going back — many retries to finish register.

## Root cause

Pending signup (`username` / `password` / `email` / `aff_code`) lived **only in `sessionStorage`**, and was written **after** the send-code await. Mainland mobile users typically background the browser to open email → tab discard / `sessionStorage` wipe → verify submit hits `noPending` even though they filled the form moments earlier. Signup password fields in the hidden panel are also often cleared by the browser, so DOM alone was not enough without an earlier durable save.

Secondary: short-laptop CSS in `od-console.css` hid `.cd-auth_panel > .volt-muted` (including `#verifyError` + verify email line) at `max-height: 820px`, so OTP errors could look like a silent / confusing failure.

## Fix (overlay-only FE)

| File | Change |
|------|--------|
| `volt/console-api.js` | Dual-write pending to **memory + sessionStorage + localStorage** (2h TTL); `resolvePendingRegister` + DOM fallback; `hydrateSignupFormFromPending` |
| `volt/console-app.js` | Save pending **before** send-code; verify uses `resolvePendingRegister`; wrong OTP **keeps** pending; rehydrate on auth-goto / boot `?auth=verify` |
| `volt/od-console.css` | Short viewport: still hide intro muted copy, **keep** `.cd-auth_error` + `:has(#verifyEmailOut)` |
| Cache bust | `console-app.js?v=api163`, `od-console.css?v=api163` |

Mirrored: `cachedeep-web/public` + `out` + `frontend-template`.

## Deploy

| Item | Value |
|------|-------|
| Symlink | `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` |
| Method | In-place volt overlay + console HTML bust + marker |
| Marker | `/opt/cachedeep/config/API163-SIGNUP-VERIFY.txt` |
| md5 | `console-api.js` `49cd586b…` · `console-app.js` `af065ae6…` · `console-auth.js` `69458f59…` |

## Smoke (browser)

| Check | Result |
|-------|--------|
| Seed pending in localStorage; wipe sessionStorage; open `?auth=verify` | Email `api163smoke@example.com` recovered |
| Submit bogus OTP `aaaaaa` | Server「code incorrect/expired」— **not** `noPending`; pending kept |
| 返回登入 → 建立帳號 | Email / username / password / referral rehydrated |
| Scripts | `?v=api163` 200 |

Evidence: `media/console/api163-signup-panel.png`, `api163-verify-after-session-wipe.png`, `api163-verify-submit-keeps-pending.png`, `api163-signup-rehydrated.png`, `api163-asset-proof.txt`  
(Also `api163-verify-submit-vp800-error-hidden.png` = pre-CSS repro at 800px height.)

## 清清

Hard refresh console until `console-app.js?v=api163`. Sign up → wait for email → enter OTP once; should register without「請重新註冊」. If the tab was backgrounded for mail, pending still survives.

## Prefs

`preferences.md` — **Signup OTP pending (live)** bullet added.

## Out of scope

- API-162 free-redeem audit (other worker) — not blocked
- No New API OTP TTL / Resend changes

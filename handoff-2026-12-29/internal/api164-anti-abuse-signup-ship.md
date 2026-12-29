---
cursor:
  subagentId: "bc-57a01aa7-6c01-5010-b472-f3ea3c3852a7"
---

# Ship: API-164 — Anti-abuse signup / OTP

Updated: 2026-11-27 (Asia/Taipei) · **LIVE** · merged with API-165 redeem + API-166 auth

## Findings (pre-fix)

| Finding | Severity | Status |
|---------|----------|--------|
| `skipCaptcha: true` or `purpose: resend_verify` skipped captcha on `/api/auth/send-verification` | Critical | Fixed |
| Same-origin `GET /api/verification` → New API (Turnstile off) | Critical | Fixed (Caddy → sidecar) |
| `api.cachedeep.com/api/verification` open | High | 403 |
| OTP cooldown email-only; no IP cap | High | Fixed (8/h) |
| Register no IP rate limit | Med | Fixed (5/h) |
| Gmail-only alias normalize | Med | Extended `+tag` providers |
| Slide challenge/ticket reusable | Med | One-time burn |
| Disposable email | Policy gap | Documented only |

## Shipped

### Sidecar (`/opt/cachedeep/opcpay-sidecar`)

| Piece | Role |
|-------|------|
| `lib/auth-rate-limit.js` | IP buckets for send / register / slide |
| `lib/captcha-grant.js` | 30m grant after captcha-gated send |
| `lib/gmail-normalize.js` | Gmail dots/`+tag` + Outlook/Yahoo/iCloud/Proton `+tag` |
| `lib/otp-cooldown.js` | Cooldown keyed by canonical email |
| `lib/slide-captcha.js` | One-time challenge + ticket |
| `server.js` | Wire gates + legacy `/api/verification`·`/reset_password` |

Preserved from siblings: API-165 redeem trim + `promo.js` sync-claim; API-166 New API `SESSION_COOKIE_*` / `CRITICAL_RATE_LIMIT=120` (not in sidecar).

### Caddy

- `cachedeep.com`: `/api/verification*` + `/api/reset_password*` → sidecar `:8790`
- `api.cachedeep.com`: those paths → **403**

### FE overlay

- `console-app.js` / `console-auth.js`: no captcha-free fallback; handle `rate_limited`
- Cache bust: `console-app.js?v=api164-166` (keeps API-166 revoke/session soft edges)
- Marker: `/opt/cachedeep/config/API164-ANTI-ABUSE-SIGNUP.txt` + `API164-LOCK.txt`

## Live smoke (2026-11-27)

| Check | Result |
|-------|--------|
| `purpose=resend_verify` w/o grant | `missing_captcha` |
| `skipCaptcha:true` | `missing_captcha` |
| `GET /api/verification` no captcha | **400** captcha |
| `api.cachedeep.com/.../verification` | **403** |
| IP send ×9 (127.0.0.1 + CF-Connecting-IP) | 8× captcha → **429 rate_limited** |
| Unauth `/api/pay/redeem` | **401** (165 intact) |
| `cachedeep-opcpay` | **healthy** |
| `new-api` SESSION_COOKIE_SECURE | **true** (166 intact) |

## Paths

- Docs: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/anti-abuse-signup.md`
- Diag: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api164-signup-diag.md`
- Media: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api164-*`

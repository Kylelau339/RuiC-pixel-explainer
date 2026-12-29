---
cursor:
  subagentId: "bc-57a01aa7-6c01-5010-b472-f3ea3c3852a7"
---

# API-164 diagnose — signup/OTP abuse

Updated: 2026-11-27 (Asia/Taipei)

## Collision note

API-165 briefly restored a pre-164 `server.js` after a bad store overwrite (missing `auth-rate-limit.js` → restart loop). API-164 bak restored and **merged**: live `server.js` md5 `6b69b1c2444306888b7ff77b4bb14870` includes 164 gates + 165 redeem trim. API-166 lives in New API `.env` + FE `console-api.js` (not conflicting sidecar auth-send blocks).

## Probe matrix

| Probe | Pre | Post (live) |
|-------|-----|-------------|
| POST `/api/auth/send-verification` `{purpose:resend_verify}` | Hit Resend (422 on fake domain) **without captcha** | `missing_captcha` |
| Same + `skipCaptcha:true` | Same bypass | `missing_captcha` |
| GET `/api/verification?email=` | New API 200/422, no captcha | Sidecar **400** `missing_captcha` |
| GET `api.cachedeep.com/api/verification` | Open to New API | **403** |
| 9× send w/ shared IP | Unlimited captcha fails → upstream | 9th **429** `rate_limited` |
| Canonical `a.b+x@gmail.com` | → `ab@gmail.com` | unchanged |
| Canonical `u+x@outlook.com` | no strip | → `u@outlook.com` |

## Files touched (signup/auth-send only)

```
internal/opcpay-sidecar/lib/auth-rate-limit.js          (new)
internal/opcpay-sidecar/lib/captcha-grant.js            (new)
internal/opcpay-sidecar/lib/gmail-normalize.js          (extend)
internal/opcpay-sidecar/lib/otp-cooldown.js             (canonical key)
internal/opcpay-sidecar/lib/slide-captcha.js            (one-time)
internal/opcpay-sidecar/server.js                       (gates + legacy paths)
internal/caddy/Caddyfile                                (mirror of VPS)
volt/console-app.js / console-auth.js                   (no New API fallback)
```

## Not changed (siblings)

- `lib/promo.js` race claim (165)
- New API `SESSION_COOKIE_SECURE` / `TRUSTED_URL` / `CRITICAL_RATE_LIMIT` (166)
- `lib/session.js` pay cookie (unchanged this ship)

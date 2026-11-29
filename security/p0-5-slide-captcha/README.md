# P0 #5 — Slide captcha gap leak (CacheDeep)

Checklist §5: challenge must not return plaintext `gap`.

## Shipped files (mirrors of CacheDeep store / VPS)

| File | Role |
|------|------|
| `slide-captcha.js` | Sidecar challenge/verify — sealed target, scenic PNG, `getSlideCaptchaStats` |
| `auth-rate-limit.js` | Adds `slideVerifyIp` |
| `slide-captcha.frontend.js` | Image UI (280px board); never sends `gap` |
| `LIVE_PROOF.md` | Public + loopback proof (API-218 + API-223 scenic restore) |

Production deploy is store mirror → `/opt/cachedeep/opcpay-sidecar` + `frontend-live`. Container must export `getSlideCaptchaStats` (admin status overlay depends on it).

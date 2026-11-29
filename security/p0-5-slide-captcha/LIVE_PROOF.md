# P0 #5 slide captcha — live proof

## API-224 (2026-11-29 Asia/Taipei) — letterbox + visual offset

**Root cause:** Board kept `paper-warm` background (coral/cream “extra” strip when box ≠ image); verify `%` could desync from displayed bg.

**Fix:** transparent board; bg absolute fill; `visualOffsetPct()` from piece vs bg rects; stamp `api224`.

**Live:** no coral strip (desktop + 360px); visual slide 3/3 + narrow 1/1 Verified; wrong → `slide_mismatch`.

Media: `media/console/api224-captcha-after.png` / `api224-captcha-after-verified.png`

## API-223 (2026-11-29 Asia/Taipei) — scenic restore

**Root cause:** API-218 CV harden left the board as same-luminance CSPRNG mid-tone noise, so humans could not see the hole. FE board was also ~318px vs PNG 280px (coral paper strip + visual-align offset mismatch).

**Fix:** procedural gradient/stripe scene + darkened hole; FE board locked to 280px; piece travel uses `bg.naturalWidth`.

**Live:**
- `cachedeep-opcpay` healthy; md5 `lib/slide-captcha.js` = `4c008aa0058046a4acb7a254f53eee53`
- `POST /api/auth/slide/challenge` → PNG scene, **no `gap`**
- verify: correct offset → ticket; wrong → `slide_mismatch`; body `gap` → `gap_not_accepted`
- Console visual slide 3/3 Verified; stamp `api223` (superseded by `api224` FE)

Media: Project store `media/console/api223-captcha-before.png` / `api223-captcha-after.png`

## Prior (API-218)

Challenge returns PNG bg + piece + opaque HMAC token only (AES-GCM sealed target). No plaintext `gap`. Failed verifies burn the challenge. IP rate on verify. `getSlideCaptchaStats` for pass-rate → Turnstile.

Template-matching the piece against the board remains possible for any visual slide captcha; burn-on-fail + IP rate + pass-rate stats (Turnstile fallback) are the remaining brakes. Phase-1 CV arms race waived.

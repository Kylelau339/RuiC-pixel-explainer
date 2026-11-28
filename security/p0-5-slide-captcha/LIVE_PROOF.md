# P0 #5 slide captcha — live proof

**When:** 2026-11-28 21:30 Asia/Taipei (UTC+8)  
**Task:** API-218 / checklist §5  
**Container:** `cachedeep-opcpay` **healthy** (export `getSlideCaptchaStats` restored)

## Challenge response (public)

`POST https://cachedeep.com/api/auth/slide/challenge`

- Keys: `bg`, `challengeId`, `expiresAt`, `ok`, `piece`, `puzzle`, `token`, `tolerance`
- **`gap` absent** (`"gap"` not in JSON)
- `bg` / `piece` are `data:image/svg+xml;base64,…`
- HMAC token body has **`seal`**, no plaintext **`target`**

## Verify with known gap

`POST …/slide/verify` with `{ token, offset: 50, gap: 50 }` → **400** `{"ok":false,"error":"gap_not_accepted"}`

## Local loopback (VPS)

Same: no `gap`; token sealed; gap field rejected.

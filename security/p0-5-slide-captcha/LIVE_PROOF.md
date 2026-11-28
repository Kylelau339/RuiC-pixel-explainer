# P0 #5 slide captcha — live proof

**When:** 2026-11-28 21:41 Asia/Taipei (UTC+8)  
**Task:** API-218 / checklist §5 + Bugbot residuals  
**Container:** `cachedeep-opcpay` **healthy**

## Challenge (public)

`POST https://cachedeep.com/api/auth/slide/challenge`

- Keys: `bg`, `challengeId`, `expiresAt`, `ok`, `piece`, `puzzle`, `token`, `tolerance`
- **`gap` absent**
- `bg` / `piece` are **`data:image/png;base64,…`** (not SVG — no `x="…"` markup leak)
- Token body has **`seal`**, no plaintext **`target`**
- Signing refuses hardcoded in-source default (`slide_secret_unconfigured`)

## Verify

| Request | Result |
|---------|--------|
| `{token, offset, gap:50}` | **400** `gap_not_accepted` |
| wrong `offset` | **400** `slide_mismatch` **and burns** challenge |
| same token again | **400** `challenge_reused` |

## Health

`GET /api/pay/health` → **200** `{"ok":true,...}` (local + public)

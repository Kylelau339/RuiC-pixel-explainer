# P0 #5 slide captcha — live proof

**When:** 2026-11-28 21:49 Asia/Taipei (UTC+8)  
**Head:** post-hardening (noisy hole + decoys)  
**Container:** `cachedeep-opcpay` **healthy**

## Challenge

- No plaintext `gap`
- `bg` / `piece` are PNG data URLs
- Puzzle metadata omits `pieceSize` / `boardWidth` (dims from PNG)
- Hole fill is independent noisy dark texture + 3 decoy dark patches (not uniform ×0.28)

## Verify

- body `gap` → `gap_not_accepted`
- wrong offset burns → reuse `challenge_reused`

## Residual

Template-matching the piece against the board remains possible for any visual slide captcha; burn-on-fail + IP rate + pass-rate stats (Turnstile fallback) are the remaining brakes.

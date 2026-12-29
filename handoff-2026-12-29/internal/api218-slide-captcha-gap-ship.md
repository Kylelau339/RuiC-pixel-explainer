---
cursor:
  subagentId: "bc-a6b748d0-ce48-5069-b9ac-a1e02b2df8e7"
---

# Ship: API-218 — P0 #5 slide captcha gap leak

Updated: 2026-11-28 22:31 Asia/Taipei (UTC+8) · **LIVE** · **PR #12 MERGED** · md5 `152b5a50fc39a628d6697ee920e78668`

## Problem

`POST /api/auth/slide/challenge` returned plaintext `gap` (and HMAC body carried readable `target`). Verify was scriptable without looking at any image.

## Fix

| Piece | Change |
|-------|--------|
| `lib/slide-captcha.js` | Challenge returns **SVG bg + piece** + opaque token; target **AES-GCM sealed** (`seal`); **no `gap`**; TTL **60s**; reject body `gap` → `gap_not_accepted`; reject legacy plaintext-`target` tokens; one-time burn; in-memory pass/fail via **`getSlideCaptchaStats`** |
| `lib/auth-rate-limit.js` | `slideVerifyIp` bucket (default 60 / 600s) |
| `server.js` | Rate-limit verify; pass `gap` through for explicit reject; import **`getSlideCaptchaStats`** (compat for admin/health overlays) |
| FE `volt/slide-captcha.js` | Render challenge images; never send `gap`; always server-verify on release; refuse load if response still contains `gap` |
| CSS | Image board 140px; cache bust `?v=api218-slide-01` |

## Crash-loop recovery

Sibling XSS agent hit missing `getSlideCaptchaStats` during half-deploy. Restored export + no-cache rebuild. Confirmed:

- `export function getSlideCaptchaStats` in container `/app/lib/slide-captcha.js`
- `docker ps` → **healthy**
- Sidecar listening on `:8790`

## Live proof (public)

```
POST https://cachedeep.com/api/auth/slide/challenge
→ keys: bg, challengeId, expiresAt, ok, piece, puzzle, token, tolerance
→ "gap" ABSENT; bg/piece are data:image/svg+xml;base64
→ token body has seal, not target

POST …/slide/verify {"token", "offset":50, "gap":50}
→ 400 {"ok":false,"error":"gap_not_accepted"}
```

Loopback `127.0.0.1:8790` same results.

## Deploy

| Item | Value |
|------|-------|
| Backup | `/opt/cachedeep/backups/api218-slide-captcha-20261128T132838Z/` |
| Marker | `/opt/cachedeep/config/API218-SLIDE-CAPTCHA-GAP.txt` |
| md5 host `lib/slide-captcha.js` | `e533fd8c2f73845c2228d38eeb17d22f` (pre no-cache; image rebuilt) |

## Paths (store)

- Sidecar: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/slide-captcha.js`
- Rate limit: `…/lib/auth-rate-limit.js`
- FE: `…/internal/frontend-template/volt/slide-captcha.js` (+ cachedeep-web mirrors)
- Checklist: `…/docs/security/fix-checklist.md` §5

## Bugbot follow-up (same day, lib-only)

| Issue | Fix |
|-------|-----|
| SVG `gapX` in markup | PNG raster via zlib; no vector attrs |
| Failed verify reusable | `markConsumed` on mismatch / invalid offset |
| Hardcoded secret fallback | Require `CD_SLIDE_*` / pay / admin secret; else `slide_secret_unconfigured` |

Deployed **`lib/slide-captcha.js` only** (server.js left for siblings). Kept `getSlideCaptchaStats` export. Re-proved healthy + public challenge PNG / no gap / burn-on-fail.

## Security review follow-up (uniform-hole CV → decoys → HMAC board)

Iteration path:
1. Uniform ×0.28 darken → noisy fill + decoys (broke unique human fit; shared decoy salt flagged)
2. Invertible seed^linear → CSPRNG static (no human edge fit with decoys)
3. HMAC(master) + darkened cut → brightness split (R≤63 vs R≥90) recovered offset (security HIGH on `17c08ba`)
4. Same-luminance HMAC hole (fixed brightness HIGH) but per-pixel HMAC stalled challenge gen (Bugbot MEDIUM)
5. Bulk CSPRNG mid-tone + same-luminance hole (Bugbot clean) but absolute `(x,y)` floor in paint let piece alone recover gapX (security HIGH on `84dabe7`)
6. **Current (live):** CSPRNG mid-tone only (fixed floors, **no** `f(x,y)`); same-luminance hole refill; no decoys; no per-pixel HMAC.

Threads replied + resolved through `70b3752`.

## Phase-1 residual — WAIVED (2026-11-28 22:30 Asia/Taipei)

**Done criterion (checklist §5):** no plaintext `gap` / no invertible paint / no darken brightness split. **Met live.**

**Waived residual:** piece↔board visual template match is inherent to any slide captcha. Do **not** chase further CV arms race in Phase-1.

**Brakes:** burn-on-fail · IP rate (`slideVerifyIp`) · pass-rate via `getSlideCaptchaStats` → Turnstile.

**Reviews on `70b3752`:** Bugbot no issues · Security no new findings · Approval agent approved.

## Live proof (position-free paint)

```
cachedeep-opcpay Up … (healthy)
POST /api/auth/slide/challenge → gap absent; bg=data:image/png;base64,…
GET  /api/pay/health → 200 (loopback + public)
md5 lib/slide-captcha.js = 152b5a50fc39a628d6697ee920e78668
  (host = container = store = PR mirror)
```

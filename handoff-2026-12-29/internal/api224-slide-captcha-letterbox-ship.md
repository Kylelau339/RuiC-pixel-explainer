---
cursor:
  subagentId: "bc-986ce3cd-5a31-56db-b6da-61bc53b90cb9"
---

# Ship: API-224 — Slide captcha letterbox + visual offset

Updated: 2026-11-29 (Asia/Taipei) · **COMPLETE · LIVE** · **PR #20 MERGED** · merge-after-live

## Root cause

Kyle still saw a **coral/cream vertical strip** on the right of the puzzle and **visual align → `slide_mismatch`**. After API-223 the scenic PNG was fine, but:

1. `.cd-slide_board` kept **`background: paper-warm / #e8e4df`** (reads as coral next to the scene). Any board box wider than the image (or radius/subpixel gap) showed that strip — the “extra part”.
2. Piece travel / verify `%` could still diverge from the **displayed** bg box (CSS shrink, border-box, short-viewport height squash). Dragging until it *looked* right sent the wrong percent.

## Fix (stamp `api224`)

| Piece | Change |
|-------|--------|
| `volt/console.css` | Board **`background: transparent`**; bg **`position:absolute; inset:0; width/height:100%`** (no letterbox); lighter piece shadow; `box-sizing: border-box` |
| `volt/od-console.css` | Same transparent board; drop short-viewport board `height:110` squash; track `width:100%` |
| `volt/slide-captcha.js` | Size wrap/board from PNG; **`visualOffsetPct()`** from piece vs bg `getBoundingClientRect` at verify |
| Cache bust | `data-stamp="api224"` · `?v=api224` · `slide-captcha.js?v=api224-slide-01` |

Sidecar image generator unchanged (scenic + darkened hole from API-223).

## Deploy

| Item | Value |
|------|-------|
| Host | `root@83.229.125.201` |
| FE backup | `/opt/cachedeep/backups/api224-fe-20261129T082721Z/` |
| Marker | `/opt/cachedeep/config/API224-SLIDE-CAPTCHA-LETTERBOX.txt` |
| Sidecar | unchanged (still scenic md5 `4c008aa0058046a4acb7a254f53eee53`) |
| FE | overlay onto `frontend-live` + Caddy reload |

## Smoke

| Check | Result |
|-------|--------|
| Stamp | `api224` on `/console/` + `/console.html` |
| Board bg | computed `transparent`; bg fills board; **no coral strip** (desktop + 360px) |
| Visual slide | **3/3 Verified** desktop + **1/1** at 360px |
| Wrong drag | `slide_mismatch` |
| Protect list | not touched |

## Media

- Before (api223 still had warm letterbox risk / Kyle report): `media/console/api224-captcha-before.png`
- After: `media/console/api224-captcha-after.png`, `api224-captcha-after-verified.png`, `api224-captcha-after-full.png`, `api224-captcha-after-narrow-verified.png`

## Paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/{slide-captcha,console-auth,console,od-console}.*`
- Repo: `security/p0-5-slide-captcha/slide-captcha.frontend.js`
- Ship: this file

## Soft rollback

Restore FE from `/opt/cachedeep/backups/api224-fe-20261129T082721Z/`.

## PR

- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/20 — **merged** (merge-after-live)

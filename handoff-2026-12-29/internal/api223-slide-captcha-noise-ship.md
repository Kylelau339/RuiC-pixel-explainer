---
cursor:
  subagentId: "bc-986ce3cd-5a31-56db-b6da-61bc53b90cb9"
---

# Ship: API-223 — Slide captcha noise → usable scene

Updated: 2026-11-29 (Asia/Taipei) · **COMPLETE · LIVE** · **PR #19 MERGED** · merge-after-live

## Root cause

API-218’s Phase-1 CV harden painted the puzzle board as **same-luminance CSPRNG mid-tone static** (hole refill matched board floors), so humans could not see where to slide; FE `.cd-slide` max-width 320px also left a warm-paper “coral” strip and made visual hole-align send the wrong offset percent.

## Fix

| Piece | Change |
|-------|--------|
| `lib/slide-captcha.js` | Replace noise paint with **procedural gradient + diagonal stripe + soft hills**; **darkened hole**; piece rim; keep sealed token / no `gap` / burn-on-fail / `getSlideCaptchaStats` |
| FE `volt/slide-captcha.js` | Piece travel uses `bg.naturalWidth` (280); board sized to PNG |
| FE `volt/console.css` + `od-console.css` | Lock `.cd-slide` / board / bg to **280px**; `object-fit: fill` |
| FE stamp | `data-stamp="api223"` · `?v=api223` / `slide-captcha.js?v=api223-slide-01` |

## Deploy

| Item | Value |
|------|-------|
| Host | `root@83.229.125.201` |
| Sidecar backup | `/opt/cachedeep/backups/api223-20261129T073755Z/` |
| FE backup | `/opt/cachedeep/backups/api223-fe-20261129T074538Z/` |
| Marker | `/opt/cachedeep/config/API223-SLIDE-CAPTCHA-SCENE.txt` |
| Sidecar | host lib → `docker compose build --no-cache opcpay-sidecar` + recreate (**healthy**) |
| FE | overlay onto mounted `frontend-live` (symlink unchanged) |
| md5 `lib/slide-captcha.js` | `4c008aa0058046a4acb7a254f53eee53` (host = container = store) |

## Smoke

| Check | Result |
|-------|--------|
| Before media | multicolor static + coral strip — `media/console/api223-captcha-before.png` |
| After media | gradient/stripe scene + dark hole; coral gone — `media/console/api223-captcha-after.png` |
| Challenge ×6 public | PNG ~39–52KB; **no `gap`** |
| HTTP verify | correct → ticket; wrong → `slide_mismatch`; `gap` body → `gap_not_accepted` |
| Visual slide | **3/3 Verified** on live console 拼圖 |
| Wrong drag | 400 `slide_mismatch` |
| Protect list | **not modified** (kylelau339/340/345/346, xmidusa, uid 10) |

## Paths

- Store sidecar: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/slide-captcha.js`
- Store FE: `…/internal/frontend-template/volt/{slide-captcha,console-auth,console,od-console}.*`
- Repo mirror: `security/p0-5-slide-captcha/`
- Media: `…/media/console/api223-captcha-{before,after,after-verified,after-full}.png`

## Soft rollback

1. Restore lib from `/opt/cachedeep/backups/api223-20261129T073755Z/` → rebuild/recreate `opcpay-sidecar`
2. Restore FE from `/opt/cachedeep/backups/api223-fe-20261129T074538Z/`

## PR

- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/19 — **merged** (merge-after-live)

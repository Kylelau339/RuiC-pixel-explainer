---
cursor:
  subagentId: "bc-29f4f853-f101-5cfb-bc74-26e7f90903ff"
---

# Model 1214 announcement banner (Live)

Published: **2026-12-15 10:16 Asia/Taipei** (`updated_at` `2026-12-15T02:16:53.316Z`)  
Task: API-256 · worker `bc-29f4f853-f101-5cfb-bc74-26e7f90903ff`

## What changed

### 1. Live site-config (data only, no sidecar reboot)

| Item | Value |
|------|--------|
| File | `/opt/cachedeep/config/site.json` |
| API | `PUT http://127.0.0.1:8790/api/site-config` with `CD_SITE_ADMIN_TOKEN` from `/opt/cachedeep/secrets/site-admin.env` |
| Public GET | `https://cachedeep.com/api/site-config` |

**Announcement fields set:**

- `enabled`: `true`
- `text_zh` (書面語 / Traditional):  
  `DeepSeek 模型已於 12 月 14 日更新，CacheDeep 已同步升級至 1214 版本。模型名稱 deepseek-v4.1-flash 不變，無需修改任何設定；價格與快取計費維持不變。如遇異常請聯絡客服。`
- `text_en`: short faithful EN parallel (no invented improvements)
- `link`: `""` (cleared; was `/docs/#cache`)
- `severity`: `info`

**Not touched:** `promo.cacheHitFree` (still `true`), `promo` labels, `welcome_deep` (`3`), billing / CacheRatio, detectors, 賬號池, denylist.

### 2. Surgical Live FE map for zh-Hans

Live `site-announce.js` already prefers `text_zh_hans`, else `HANS_ANNOUNCE[text_zh]`. Sidecar `normalizeSiteConfig` **strips** unknown announcement keys (no `text_zh_hans` persistence without a sidecar lib change + restart), so Simplified was added to the existing Live-ahead map:

- File: `/opt/cachedeep/frontend-live/volt/site-announce.js`  
  (symlink → `/opt/cachedeep/frontend-next-20261123-api141-auth-fit-motion`)
- Added Trad → Hans entry for the 1214 string (kept prior 開幕優惠 / 命中完全不計費 entries)
- Static asset only — **no** Caddy / sidecar restart

Simplified string:

`DeepSeek 模型已于 12 月 14 日更新，CacheDeep 已同步升级至 1214 版本。模型名称 deepseek-v4.1-flash 不变，无需修改任何设定；价格与缓存计费维持不变。如遇异常请联络客服。`

### 3. Dismiss / expiry

- Banner already has × dismiss → `sessionStorage` key `cd_announce_dismiss_v1:…` (session-scoped).
- **No expiry** — mechanism does not require one.

## Backups (VPS)

`/opt/cachedeep/backups/model-1214-announce-20261215T021627Z/`

- `site.json` (pre-change)
- `site-announce.js` (pre-change)

## Store mirrors

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/config/site.json` — synced to Live announcement
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/live-mirrors/site.json.live-1214`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/live-mirrors/site-announce.js.live-1214`

## How to edit or remove

### Edit copy (Admin UI)

1. Open `https://cachedeep.com/admin/` as New API admin/root.
2. **公告／優惠** → change 繁中 / EN → save (PUT `/api/site-config`).
3. If Simplified must track a new Trad string, also update Live `HANS_ANNOUNCE` in `frontend-live/volt/site-announce.js` (or teach sidecar to keep `text_zh_hans` and PUT that field).

### Edit via API (on VPS)

```bash
# token from /opt/cachedeep/secrets/site-admin.env — do not paste into chat
curl -sS -X PUT 'http://127.0.0.1:8790/api/site-config' \
  -H "Authorization: Bearer $CD_SITE_ADMIN_TOKEN" \
  -H 'Content-Type: application/json; charset=utf-8' \
  -d '{"announcement":{"enabled":true,"text_zh":"…","text_en":"…","link":"","severity":"info"}}'
```

### Turn banner off (keep promo billing as-is)

```json
{"announcement":{"enabled":false}}
```

Same PUT. Does **not** change `promo.cacheHitFree`.

### Restore pre-1214 announcement from backup

```bash
cp /opt/cachedeep/backups/model-1214-announce-20261215T021627Z/site.json \
   /opt/cachedeep/config/site.json
# optional: restore FE map
cp /opt/cachedeep/backups/model-1214-announce-20261215T021627Z/site-announce.js \
   /opt/cachedeep/frontend-live/volt/site-announce.js
```

Or PUT the previous 開幕優惠 texts + `link: "/docs/#cache"`.

## Verify (2026-12-15)

| Check | Result |
|-------|--------|
| `GET /api/site-config` shows new `text_zh` / `enabled` | OK |
| Homepage 繁體 banner | OK — exact Trad copy |
| Homepage 简体 **fresh load** | OK — exact Hans copy |
| Homepage 简体 **live lang switch** | Intermittent race (badge flips; announce text sometimes stays Trad until reload) |
| Console 繁 / 简 | OK — exact copies |
| Dismiss × | OK — hides for session |
| `/admin/` | 200 — gate loads |
| `/api/admin/detectors` | 401 `missing_session` (expected unauth); **no sidecar code change** this ship |

**Note:** With `promo.cacheHitFree` still true, the bar stays **loud** and shows the 命中完全不計費 / 命中完全不计费 badge beside the 1214 copy. Billing was intentionally left alone.

## Evidence

`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/model-1214-announce/`

- `banner-01-home-zh-hant.png`
- `banner-02-home-zh-hans.png` (live-switch fail sample)
- `banner-03-console-zh-hant.png`
- `banner-04-console-zh-hans.png`
- `banner-05-console-dismissed.png`
- `banner-06-admin.png`
- `banner-07-home-zh-hans-fresh-load.png`
- `banner-cachedeep-1214-verify.webm`

## No git PR

Live config + surgical static FE on VPS only. No change pushed to `RuiC-pixel-explainer`.

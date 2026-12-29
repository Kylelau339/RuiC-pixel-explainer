---
cursor:
  subagentId: "bc-c7c9593c-57bc-5b55-a63c-16819adae5df"
---

# Ship: API-183 — Console Hans i18n (tabs + Invite + panel audit)

Updated: 2026-11-27 22:20 Asia/Taipei (UTC+8) · **LIVE**

## Symptom

Language switcher set to **简**, but console still showed Traditional Chinese on:

- Nav tabs: 總覽 / 快速開始 / API 金鑰 / 數據看板 / 餘額 / 邀請 / 設定
- Invite panel: 分享邀請碼…, 邀請碼 / 邀請連結 / 複製邀請連結, etc.

Header / promo already switched to 简; Status stayed EN (ok).

## Root cause

Logged-in console chrome had **hardcoded zh-Hant HTML** without `data-i18n`. `overlay.js` `applyDict` only rewrites `[data-i18n]` nodes, so 简 left those strings stuck in 繁. Dictionary already had many `console.*` / `rt.invite.*` Hans strings; tabs + Invite static labels were never wired.

## Fix (overlay-only FE)

| Change | Detail |
|--------|--------|
| `console/index.html` | `data-i18n` on nav tabs, Invite static copy, and audited tokens / usage / credits / settings chrome |
| `volt/dictionaries.js` | New keys: `console.tab.*`, `console.invite.*`, `console.keys.*`, `console.credits.*`, `console.settings.*`, `console.usage.col.*`, … (en / zh-Hant / zh-Hans) |
| `volt/overlay.js` | `data-i18n-mode="aria-label"` support (nav / invite share aria) |
| Cache bust | `overlay.js?v=api183-hans`, `dictionaries.js?v=api183-hans`, `i18n.js?v=api183-hans`, `console-app.js?v=api183-hans` |
| Stamp | `data-stamp="api183-console-hans"` |

Mirrored: `internal/frontend-template/` + `internal/cachedeep-web/public/` + `internal/cachedeep-web/out/`.

Skipped JS-owned nodes (`#healthChip`, `#payPackSummary`, `#payContinueBtn`, `#usageEmpty`) so delayed `applyDict` cannot clobber runtime text.

## Deploy

| Item | Value |
|------|-------|
| Symlink | `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (**unchanged**) |
| Method | In-place overlay of console HTML + volt files |
| Marker | `/opt/cachedeep/config/API183-CONSOLE-HANS.txt` |
| Backup | `/opt/cachedeep/backups/api183-20261127T141744Z/` |
| md5 (live) | `console/index.html` `b4a8e3a9…` · `dictionaries.js` `a6bc618d…` · `overlay.js` `535822e3…` · `i18n.js` `8207cb32…` · `console-app.js` `504c6490…` |

## Proof

| Artifact | What |
|----------|------|
| `media/console/api183-tabs-hans.png` | 简 selected · tabs 总览/快速开始/API 密钥/数据看板/余额/邀请/设置 |
| `media/console/api183-invite-hans.png` | 简 · 分享邀请码 / 邀请码 / 邀请链接 / 复制邀请链接 |
| `media/console/api183-tabs-hant.png` | 繁 selected · tabs still TC |
| `media/console/api183-invite-hant.png` | 繁 · 分享邀請碼 / 邀請碼 / 邀請連結 |
| `media/console/api183-asset-proof.txt` | Programmatic tab + invite asserts |

Live smoke user `api183t89217` (uid 85) disabled after capture; no secrets in this doc.

## Prefs

Matches `preferences.md`: public copy 書面語; 繁 / 简 / EN. Status remains EN.

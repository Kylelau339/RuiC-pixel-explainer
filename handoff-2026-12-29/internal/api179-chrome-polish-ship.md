---
cursor:
  subagentId: "bc-d1819618-f461-5c01-afe4-d53de1ef3a85"
---

# Ship: API-179 — Chrome popup / chip polish

Updated: 2026-11-27 (Asia/Taipei) · **COMPLETE** · extension **v0.6.4** (merged with API-175…178)

## Goal

Fix pack for DeepSelect popup / sidepanel / selection chip: **chip covering text**, **sidePanel gesture**, **i18n**, **login bind**. Match site OD paper after API-175. Merge with 175–178 into one flat zip.

## Delivered

| Item | Path |
|------|------|
| Source | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/` **v0.6.4** |
| Flat zip | `media/extension/cachedeep-chrome-selection-ai.zip` (+ `artifacts/` copy) |
| Ship note | this file |
| Proofs | `media/extension/api179-*` |
| Prior sidepanel | API-131 gesture notes preserved + hardened |

## Fixes

### 1. Chip covering text

- `selectionRect()` uses **first/last `getClientRects()`** (edge line), not mid-box union.
- `placeBar()` prefers clear **below** (gold shot), flips if overlap, soft viewport clamp that **cannot** re-introduce overlap.
- Final `chipOverlapsSelection()` guard with **GAP = 16**.
- Keeps API-176 double-rAF chip enter.

### 2. Side panel gesture

- `resolveWindowIdSync()` → cached id or `chrome.windows.WINDOW_ID_CURRENT`.
- `openSidePanelFromPopup()` calls `chrome.sidePanel.open` **before any await**.
- Checkbox「侧边模式」no longer `await savePref` before open.
- Button path always uses sync-open helper (not only when cache hit).

### 3. i18n

- Content chip + result chrome listen to `uiLang` (prefs + `storage.onChanged`).
- Labels via `DeepSelectI18n.t` (简 / 繁 / EN).
- Popup: `applyUiLang(pref)` **before** storage round-trip so UI flips immediately.

### 4. Login / bind

- Merged onto API-177 hardened `bind-content.js` (official host + `cdx_` token check).
- **Same-tab poll** while `?ext=1` (storage event only fires cross-tab).
- Rearm on focus / visibility / pageshow; ~5 min timeout with toast.
- Popup refreshes auth on focus / visibility after console return.

## Merge with 175–178

| API | Topic | Status in v0.6.4 |
|-----|-------|------------------|
| 175 | OD paper redesign | tokens in `popup.css` / content `SHADOW_CSS` / fonts |
| 176 | Smooth motion | motion tokens + chip/popup/stream caret |
| 177 | Anti-abuse | `security.js`, bind host/token gates, prefs sanitize |
| 178 | Stream reliability | soft 502/503/504 retry, scrub eco / friendly errors |
| **179** | Chip / gesture / i18n / login | this ship |

Sibling notes: `internal/api175-chrome-od-redesign-ship.md`, `api176-chrome-motion-ship.md`, `api177-chrome-anti-abuse-ship.md`, `api178-chrome-stream-ship.md`.

## Proofs

| Shot | Path |
|------|------|
| Chip clear of text (zh) | `media/extension/api179-chip-clear.png` |
| i18n EN flip | `media/extension/api179-i18n-en.png` |
| Login CTA + OD paper popup | `media/extension/api179-login-cta.png` |
| Gesture / checklist board | `media/extension/api179-gesture-sidepanel.png` |
| Proof HTML | `media/extension/_proof-api179-polish.html` |

## Load / verify

1. Load unpacked `internal/chrome-selection-ai` or flat zip root (**v0.6.4**).
2. Select text near page top/bottom — chip stays clear of highlight (GAP ≥ 16).
3. 设置 → 界面语言 简/繁/EN — popup + in-page chip labels flip immediately.
4. 对话 → **打开侧边栏** — opens without gesture error (Chrome 116+).
5. 划词 → 登录并绑定 → console `?ext=1` → after same-tab login, bind toast without refresh.

## Non-goals

- Chrome Web Store upload
- Sidecar/VPS deploy (unchanged for this pack)
- GitHub PR in RuiC-pixel-explainer (extension lives in Project store)

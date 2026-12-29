---
cursor:
  subagentId: "bc-2e296c7a-2423-57f6-a661-35b1e3e6be7a"
---

# Ship: API-185 — Sidebar ↔ popup toggle UX

Updated: 2026-11-27 (Asia/Taipei) · **COMPLETE** · extension **v0.6.5** (merged on v0.6.4 / API-175…179)

## Goal

Kyle bug: Chat sidepanel checkbox「側邊模式」was useless — enabling side mode left **no way back** to the toolbar popup. Fix with a real open/close control, always-visible「改回彈出視窗」, document Chrome’s missing `sidePanel.close()`, keep toolbar popup primary + OD paper + no NTP hijack.

## Delivered

| Item | Path |
|------|------|
| Source | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/` **v0.6.5** |
| Flat zip | `media/extension/cachedeep-chrome-selection-ai.zip` (+ `artifacts/` copy) |
| Ship note | this file |
| Proofs | `media/extension/api185-*` |
| Proof HTML | `media/extension/_proof-api185-sidebar-toggle.html` |

## UX changes

### Popup (toolbar primary)

- Removed dead「侧边模式」checkbox from Chat.
- Chat keeps a single **打开侧边栏** button (gesture-safe `sidePanel.open` preserved from API-179).
- Settings → **显示模式**: open-side button + Chrome note.

### Side panel (way back)

- Removed checkbox.
- **改回弹出窗口** in three places: header, Chat bar (primary), Settings「显示模式」.
- Click path: clear `preferSidePanel` → `CD_CLOSE_SIDE_PANEL` → SW keeps `openPanelOnActionClick: false`, briefly `setOptions({ enabled: false })` to dismiss, then re-enables `sidepanel.html` so open still works.
- System hint: toolbar icon opens popup; if panel still visible, use Chrome’s ×.

### Chrome limitation (documented in UI + this note)

- MV3 has **no** `chrome.sidePanel.close()`.
- This build never sets `openPanelOnActionClick: true`; `action.default_popup` stays the toolbar UI.
- Dismiss = disable/re-enable panel options; user × is the fallback.

## Merge with v0.6.4 (175–179)

| API | Topic | Status in v0.6.5 |
|-----|-------|------------------|
| 175 | OD paper redesign | preserved |
| 176 | Smooth motion | preserved |
| 177 | Anti-abuse | preserved |
| 178 | Stream reliability | preserved |
| 179 | Chip / gesture / i18n / login | preserved (`openSidePanelFromPopup` unchanged) |
| **185** | Sidebar toggle / way back | this ship |

## Files touched

- `manifest.json` → **0.6.5**
- `popup.html` / `sidepanel.html` — controls
- `popup.js` — `closeSidePanelToPopup` + wire `.js-back-to-popup` / `.js-open-side-panel`
- `background.js` — `CD_CLOSE_SIDE_PANEL` + `closeSidePanelToPopup()`
- `i18n.js` — `backToPopup` / `displayMode*` / `sidePanelBackHint` / `sidePanelChromeNote` (简/繁/EN)
- `popup.css` — header back + chat hint
- `README.md` — v0.6.5 note

## Proofs

| Shot | Path |
|------|------|
| Board / checklist | `media/extension/api185-board.png` |
| Chrome note (alias) | `media/extension/api185-chrome-note.png` |
| Popup Chat · open only | `media/extension/api185-popup-chat.png` |
| Sidepanel · back buttons | `media/extension/api185-sidepanel-back.png` |
| Settings · 显示模式 | `media/extension/api185-settings-toggle.png` |
| Proof HTML | `media/extension/_proof-api185-sidebar-toggle.html` |

## Load / verify

1. Load unpacked `internal/chrome-selection-ai` or flat zip root (**v0.6.5**).
2. Toolbar icon → popup Chat → **打开侧边栏** (no checkbox).
3. In sidepanel: header / Chat / Settings each show **改回弹出窗口**.
4. Click back → panel dismisses (or ×); toolbar icon opens popup again.
5. Confirm 175–179 still present (OD paper, chip gap, stream soft-retry, no API key field).

---
cursor:
  subagentId: "bc-80b3061c-96b1-5823-b945-a31274451869"
---

# Ship: API-131 — DeepSelect loop 2

Updated: 2026-11-22 (UTC) · **COMPLETE** (extension **v0.5.2**; sidecar eco+stream **LIVE**)

## Product name

**DeepSelect by CacheDeep**（中文：DeepSelect · CacheDeep 划词助手）

Manifest `name`, popup/side panel header, result card brand, Store draft.

## Zip

| Item | Path |
|------|------|
| Source | `internal/chrome-selection-ai/` **v0.5.2** |
| Flat zip | `media/extension/cachedeep-chrome-selection-ai.zip` |
| Artifacts | `artifacts/cachedeep-chrome-selection-ai.zip` |
| Plan | `docs/chrome-extension-loop2.md` |

## v0.5.2 — side panel fix

### Root cause

`chrome.sidePanel.open()` **requires a live user gesture**. Old path:

1. Popup button → `sendMessage({ type: "CD_OPEN_SIDE_PANEL" })` (popup has **no** `sender.tab`)
2. SW `openSidePanel()` **`await chrome.storage.sync.set({ preferSidePanel: true })` first**
3. Then `sidePanel.open({ windowId })` — gesture already gone → Chrome rejects (`may only be called in response to a user gesture`)
4. Fallback `windows.getCurrent()` in SW is also after awaits / wrong context

Not a permissions/path/Chrome-version/`only-on-对话` regression — those were fine (`sidePanel` permission + `side_panel.default_path` present).

### Fix

- Popup caches `windowId` on load; click calls `chrome.sidePanel.open({ windowId })` **synchronously** (no await before open), then persists pref / closes popup
- SW handler: if `msg.windowId` provided, `open()` **before** any storage await
- `setOptions({ path: "sidepanel.html", enabled: true })` on startup

### Proof (real Chromium + unpacked ext)

- Click **Open side panel** on 对话 → CDP target `sidepanel.html` title **DeepSelect — Side panel** appears
- Shots: `12-chat-open-side-btn.png`, `14-sidepanel-page.png`

## v0.5.1 delta

1. **侧边模式 only on 对话** — removed open/toggle from 划词 + 设置; chat tab has `打开侧边栏` + `侧边模式` checkbox (side panel UI keeps toggle only).
2. **Session-based history** — `cd_chat_sessions_v1` in `chrome.storage.local`; session select + **新对话**; persist title + messages; clear = clear current session; migrates legacy `chat:<url>` arrays once.
3. **Stream polish** — incremental bubble (no full remount per delta); rAF-coalesced paint; stable `.stream-cursor`; progressive markdown via `md.js` (complete fences/blocks as HTML, open fence stays escaped).
4. **介面語言** — expanded `data-i18n` coverage; `DeepSelectI18n.apply()` re-renders popup/side panel immediately on change; persist `uiLang`; apply on open; storage sync across popup ↔ side panel.

## How side panel opens

1. Popup → **对话** → **打开侧边栏** (`CD_OPEN_SIDE_PANEL`)  
2. Optional: check **侧边模式** on 对话 (preference only)  
3. Chrome API: `chrome.sidePanel.open({ windowId })` with `side_panel.default_path = sidepanel.html`  
4. Does **not** steal the toolbar icon click (popup still default)

## Requirements checklist

| # | Item | Status |
|---|------|--------|
| 1 | Eco text-only / Flash on image | Client always sends public flash; sidecar + routing-proxy force `text_simple`→eco for text-only; vision→flash |
| 2 | Side panel | **对话-only** open/toggle; `sidepanel.html` |
| 3 | True token streaming | SSE + polished rAF/md/cursor UX |
| 4 | File/image input | Composer attach; images → Flash |
| 6 | UI i18n 简/繁/EN | Immediate re-render on 设置 change; persist + apply on open |
| 7 | Brand DeepSelect | Manifest + UI |
| 8 | Toast fix | `position:fixed` + `nowrap` + `horizontal-tb` |
| 9 | Chat history | **Multi-session** list/switch/new/clear; popup + side panel |
| 10 | Keep v0.4 features | Compact chip, policy, shortcuts, notes, blacklist, invite, etc. |

## Sidecar / VPS

### Deploy stamp (LIVE)

| Field | Value |
|-------|--------|
| Stamp | **2026-11-22T09:48Z** |
| Host | `root@83.229.125.201` |
| Paths | `/opt/cachedeep/opcpay-sidecar`, `/opt/cachedeep/routing-proxy` |
| Containers | `cachedeep-opcpay`, `cachedeep-routing` — rebuilt + recreated |
| Health | `GET /api/ext/health` → `200` `{ok:true, model:"deepseek-v4.1-flash", bind:true}` |
| Stream probe | `POST /api/ext/trial/chat` `stream:true` → SSE, `X-CD-Route: eco` |

## Proofs

| Shot | Path |
|------|------|
| Kyle chat (before brand) | `media/extension/ux-loop2/01-chat-popup.png` |
| Kyle broken toast | `media/extension/ux-loop2/02-toast-broken.png` |
| Fixed horizontal toast | `media/extension/ux-loop2/03-toast-fixed.png` |
| DeepSelect chat proof | `media/extension/ux-loop2/04-deepselect-chat.png` |
| Compact chip | `media/extension/ux-loop2/05-chip-compact.png` |
| Stream mid (md + cursor) | `media/extension/ux-loop2/06-stream-mid.png` |
| Stream done | `media/extension/ux-loop2/07-stream-done.png` |
| Chat EN + sessions/side controls | `media/extension/ux-loop2/08-chat-sessions-en.png` |
| Settings EN (UI language) | `media/extension/ux-loop2/09-settings-en.png` |
| Home EN — **no** side-panel controls | `media/extension/ux-loop2/10-home-no-sidepanel.png` |
| Stream polish GIF | `media/extension/ux-loop2/11-stream-polish.gif` |
| Chat tab Open side panel btn | `media/extension/ux-loop2/12-chat-open-side-btn.png` |
| Side panel page after open | `media/extension/ux-loop2/14-sidepanel-page.png` |

## Load

1. Load unpacked `internal/chrome-selection-ai` or flat zip root (**v0.5.2**).  
2. 设置 → 界面语言 → 简/繁/EN — strings should flip immediately.  
3. 对话 → session select / 新对话; **打开侧边栏** only here (should open Chrome side panel).  
4. Send a chat — tokens append smoothly with stable cursor + progressive markdown.

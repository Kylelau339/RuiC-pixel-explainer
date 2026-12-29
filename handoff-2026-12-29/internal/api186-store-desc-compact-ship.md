---
cursor:
  subagentId: "bc-2e296c7a-2423-57f6-a661-35b1e3e6be7a"
---

# Ship: API-186 — Web Store desc + compact Chat

Updated: 2026-11-28 (Asia/Taipei) · **COMPLETE** · extension **v0.6.6**

## Goal

Kyle follow-up on v0.6.5: (1) Chrome Web Store `description` over 132-char limit; (2) Chat tab wasted on fat「開啟側邊欄」+ `displayModeHelp` promo; (3) `sidePanelBackHint` stuck as permanent English chat filler. Keep toolbar popup-primary; **no**「側邊模式」checkbox.

## Description (verified ≤132)

```
DeepSelect · CacheDeep 划词助手 — select→summarize/translate/explain; page chat. Device trial + account Deep.
```

| Metric | Value |
|--------|-------|
| Character count (`[...s].length`) | **105** |
| Limit | 132 |
| Version | **0.6.6** |

## Chat compact

- Page context = **one thin line** in `.chat-toolbar` (with title).
- 「打开侧边栏」/「改回弹出窗口」= **text link** (`.btn-link`) on that row — not a full-width pill + paragraph.
- Long `displayModeHelp` only in **Settings → 显示模式** (and as `title` tooltip on the link).
- Empty Chat shows messages area + composer; no sidebar promo block.

## Sticky hint fix

- `closeSidePanelToPopup` uses **toast-only** (`showModeToast`) — never `appendMessage` / session save.
- On `loadSessions`, purge prior `system` messages matching `sidePanelBackHint` (简/繁/EN + legacy prefixes) and persist if cleaned.

## Delivered

| Item | Path |
|------|------|
| Source | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/` **v0.6.6** |
| Flat zip | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/cachedeep-chrome-selection-ai.zip` |
| Ship note | this file |
| Proof · Chat compact | `media/extension/api186-chat-compact.png` |
| Proof · Sidepanel | `media/extension/api186-sidepanel-compact.png` |
| Proof · Settings mode | `media/extension/api186-settings-mode.png` |

## Load / verify

1. Load unpacked or flat zip (**v0.6.6**).
2. Confirm Store listing description ≤132 (see string above).
3. Popup → 对话: thin page line + compact「打开侧边栏」link; input visible; no help paragraph.
4. Sidepanel → header「改回弹出窗口」; Chat has thin link only; Settings still explains mode.
5. Switch back → brief toast, **not** a permanent chat system bubble.

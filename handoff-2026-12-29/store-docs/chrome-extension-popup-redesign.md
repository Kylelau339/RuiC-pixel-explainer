# CacheDeep Chrome 划词助手 — Popup 成品重做

Shipped: **API-128** · 2026-11-22 · see `internal/api128-extension-popup-redesign-ship.md` · zip `media/extension/cachedeep-chrome-selection-ai.zip`

## Goal

Ship a **production** Chrome MV3 extension (not a prototype): toolbar **popup** (not a full options page), CacheDeep website design language + smooth motion, login-based Deep usage (no API key / endpoint typing), selection tools that do not cover text, and an in-popup chat with **current page context only** (no web search).

## Kyle feedback (must fix)

| Issue | Fix |
| --- | --- |
| 懸浮窗擋住選中文字 | Reposition action chip **above or below** selection with gap; never center over the highlight |
| Options「連接設置」 | **Remove entirely** (API Key / Endpoint / 模型 fields + copy) |
| Manual API key after trial | **Login to CacheDeep** → use account Deep; hardcoded official API only |
| Click extension icon opens webpage | `action.default_popup` compact popup (ref: H Proxy style toolbar panel) |
| Flat / no motion | Add intentional enter/exit + micro-interactions matching site |
| Chat | DeepSeek [chat-demo](https://github.com/deepseek-ai/chat-demo)–style chat **inside popup**; inject **current tab page text/selection/title/URL** only; **no websearch** |
| Translate | More target languages; **thinking off** for translate |

## UX

### Toolbar popup

- Compact dark panel (~360×520), CacheDeep logo + name hero-level in popup header.
- Tabs or sections: **划词** status / trial+login, **对话** chat, optional **设置** (languages, defaults only — no keys).
- Logged out + trial remaining: show trial Deep + primary CTA 前往控制台登录 (opens console; after bind, popup refreshes).
- Logged in: show Deep balance (or “已连接账户”), no key fields.
- Design tokens from live site / `internal/cachedeep-web` (avoid generic purple AI look). Written Chinese UI.

### In-page selection

- On mouseup selection: floating **总结 / 翻译 / 解释** chip.
- Place with viewport collision: prefer above selection; else below; never overlap the selected glyphs.
- Smooth fade/scale-in; result panel also animated; copy + close.
- Translate: language menu (至少：简体中文、繁體中文、English、日本語、한국어、Français、Deutsch、Español、Português、Русский、العربية、ไทย、Tiếng Việt、Italiano).
- Translate requests: disable thinking (`thinking: false` / equivalent for flash).

### Chat (popup)

- Streamed messages, input composer, clear history.
- System/context: truncated plain text from active tab (title, URL, visible text or selection) — no browsing tools, no search.
- Model fixed `deepseek-v4.1-flash` via CacheDeep only.

## Auth (no typed keys)

1. Keep **1 Deep / device** trial via existing `/api/ext/trial/*`.
2. After trial: user must **login**. Extension must **not** ask for `sk-` or custom Endpoint.
3. Implement bind flow, e.g.:
   - Popup → open `https://cachedeep.com/console/` (or `/ext/authorize`) with `?ext=1`.
   - Logged-in page (content script on cachedeep.com) + sidecar `POST /api/ext/bind` (session cookie / JWT) → mint **extension-scoped** token stored in `chrome.storage.local`.
   - All chat/划词 calls go through CacheDeep official host only (hardcoded); never user-editable base URL.
4. Logout clears stored bind token.

Sidecar changes live on VPS as needed; mirror under `internal/opcpay-sidecar/`.

## Deliverables

1. Source: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/` (flat: `manifest.json` at package root).
2. Flat zip: `media/extension/cachedeep-chrome-selection-ai.zip` (+ `artifacts/` copy).
3. Proof shots under `media/extension/`: popup idle, popup chat, selection chip not covering text, translate lang menu, login/bind state.
4. Ship note: `internal/api128-extension-popup-redesign-ship.md`.
5. Update `docs/chrome-selection-ai-plan.md` pointer + README load steps.
6. If sidecar changed: VPS reload + smoke bind/trial/chat.

## Non-goals

- Chrome Web Store listing upload.
- NTP / homepage / search hijack / promo popups.
- Web search / tools beyond current page context.
- Second public model id (eco stays server routing only).

## Refs

- Pain: `media/extension/ux-float-blocks-text.png`, `ux-options-connection.png`
- Popup shape ref: `media/extension/ux-ref-toolbar-popup.png`
- Prior plan: `docs/chrome-selection-ai-plan.md`
- Site design: live https://cachedeep.com + `internal/cachedeep-web/`
- Chat UX ref: https://github.com/deepseek-ai/chat-demo (structure only; restyle to CacheDeep)

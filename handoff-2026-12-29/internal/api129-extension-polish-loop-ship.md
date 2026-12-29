---
cursor:
  subagentId: "bc-80b3061c-96b1-5823-b945-a31274451869"
---

# Ship: API-129 — Extension polish loop (+ Kyle translate add-on)

Updated: 2026-11-22 (UTC) · **COMPLETE** (extension **v0.3.3** — compact chip + 设置使用须知)

## Goal

Polish loop after API-128: motion, dark/light theme, persist tab + chat-by-URL, scrub admin notes, language setting drives 翻译, **horizontal chip**, result card = shots 04/05 with working **复制** + **继续问**. Kyle add-on: **remove in-page translate language dropdown** — click 翻译 runs immediately with 设置 default.

## Delivered

| Item | Path / detail |
|------|----------------|
| Source | `internal/chrome-selection-ai/` (**v0.3.3**) |
| Flat zip | `media/extension/cachedeep-chrome-selection-ai.zip` + `artifacts/cachedeep-chrome-selection-ai.zip`（`manifest.json` at zip root） |
| Plan | `docs/chrome-extension-polish-loop.md` |

### Kyle add-on + chip

- Normal click on **翻译** → `requestAction("translate")` with prefs `translateLang` (default `zh-Hans`); **no** language menu.
- Optional secondary only: **Alt / ⌘ + 翻译** opens language menu (not the default path).
- Chip in open shadow DOM: `inline-flex` row, `writing-mode: horizontal-tb`, `white-space: nowrap`, `direction: ltr` — glyphs stay horizontal.

### Result card / copy / follow-up

- Header: `CacheDeep` · lime square · action · × (shot 04/05 chrome).
- Working **复制** (`clipboard.writeText` + `execCommand` fallback + toast).
- **继续问** composer → `CD_FOLLOWUP` on selection context.
- Theme follows 设置 (`dark` / `light` / `system`) on host `data-theme`.

### Popup

- Stronger tab / shell / thinking motion.
- Persist `lastPopupTab` in `chrome.storage.local`.
- Chat messages keyed by page URL (`chat:<url>`).
- 设置: default translate language + appearance; help text states one-click translate.
- **使用须知**（v0.3.3）：书面中文政策说明 — 使用即同意；选区／页上下文／对话发往 CacheDeep API；无联网搜索；试用／账户 Deep 计费。链接：`https://cachedeep.com/privacy/`、控制台、`cachedeep.com`。

### Chip size (v0.3.3)

- Tooltip-compact: bar `padding:2px` / `radius:7px`; btn `padding:3px 8px` / `font:12px` / no min-height 32.
- Proof measure: chip height ≈26px vs selection line ≈31px（shot 11）.

### Admin notes

- No 管理员 / Admin / ops footnotes in extension UI or system prompts (verified scrub).

## Proof screenshots

| Shot | Path |
|------|------|
| Horizontal chip, no lang picker | `media/extension/ux-loop/07-chip-horizontal-fixed.png` |
| Result card + 复制 + 继续问 | `media/extension/ux-loop/08-result-card-followup.png` |
| 设置 default lang | `media/extension/ux-loop/09-settings-default-lang.png` |
| Kyle chip too big (before) | `media/extension/ux-loop/10-chip-too-big.png` |
| Compact chip vs selection | `media/extension/ux-loop/11-chip-compact.png` |
| 设置使用须知 | `media/extension/ux-loop/12-settings-policy.png` |
| Kyle unwanted picker (before) | `media/extension/ux-loop/06-translate-lang-picker-unwanted.png` |

## Load

1. `chrome://extensions` → 开发者模式 → 加载已解压 → `internal/chrome-selection-ai`  
   或解压 flat zip（manifest 在根目录）。
2. 设置里选默认翻译语言 → 划词点「翻译」应立刻出结果，不弹语言下拉。
3. Chip 应紧凑（约一行选区高度），三字横向。
4. 设置底部可见「使用须知」与隐私／控制台链接。

## Non-goals (unchanged)

- Chrome Web Store upload  
- Web search  
- Typed API keys / Endpoint  

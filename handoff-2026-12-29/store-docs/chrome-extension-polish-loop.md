# Extension polish loop (API-129)

Shipped: **API-129** · 2026-11-22 · see `internal/api129-extension-polish-loop-ship.md` · zip `media/extension/cachedeep-chrome-selection-ai.zip` (**v0.3.3** — compact chip + 设置使用须知)

Kyle feedback after v0.3.1. Ship another **成品** zip.

## Shots (store)

- `media/extension/ux-loop/01-chat-context.png` — chat works; page title shown
- `media/extension/ux-loop/02-thinking-static.png` — only static「思考中...」, no motion
- `media/extension/ux-loop/03-chip-vertical-text.png` — **bug**: 总结/翻译/解释 characters stacked vertically
- `media/extension/ux-loop/04-result-card-best.png` — **gold standard** loading chrome (light card)
- `media/extension/ux-loop/05-result-card-filled.png` — same card with content; **复制 broken**; no continue-ask

## Must fix

1. **Animations** — stronger tab/page switch motion in popup; thinking state needs real motion (not bare「思考中」); result card enter/stream feel. Match CacheDeep / image-4 chrome.
2. **Dark + light theme** — toggle in 设置; persist; follow system optional; both popup and in-page result card.
3. **Persist popup tab** — remember last tab (划词/对话/设置) across popup close and page navigations (`chrome.storage.local`).
4. **Persist page chat context** — when switching pages, either keep chat keyed by tab URL or clearly reset; do not silently jump UI back to 划词 if user was on 对话.
5. **No admin notes** — scrub any 管理员 / Admin / ops footnotes from extension UI and system prompts (project preference).
6. **Language setting must work** — changing translate target in 设置 actually drives 翻译 requests; verify + fix. **No in-page language picker** on 翻译 click (shot `06-translate-lang-picker-unwanted.png`); use 设置 default immediately.
7. **Chip text horizontal** — fix CSS so 总结/翻译/解释 are one line horizontal (see shot 03). Never `writing-mode: vertical-*` / crushed width.
8. **Result UI = image 4/5** — light (and dark twin) card: `CacheDeep` · lime square · action · X; body; working **复制**; add **继续问** composer so user can follow up on the selection without only popup chat.
9. **Copy must work** — clipboard write with fallback; toast on success/fail.
10. Rebuild flat zip `media/extension/cachedeep-chrome-selection-ai.zip` + artifacts; new proofs; append ship note.

## Non-goals

- Chrome Web Store upload
- Web search

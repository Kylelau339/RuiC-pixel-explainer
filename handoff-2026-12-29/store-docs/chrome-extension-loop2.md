# Extension loop 2 (API-131)

Shipped: **API-131** · 2026-11-22 · `internal/api131-extension-loop2-ship.md` · zip **v0.5.2** `media/extension/cachedeep-chrome-selection-ai.zip`

Shots: `media/extension/ux-loop2/01-chat-popup.png`, `02-toast-broken.png` (收藏 toast 打直／溢出 — must fix).

## Product name

**DeepSelect by CacheDeep**（中文展示：DeepSelect · CacheDeep 划词助手）. Manifest `name` / popup header / Store listing. Not a second brand; CacheDeep stays primary mark.

## Requirements

1. **Eco when no photo** — text-only 划词/对话 → route eco server-side (same public display model `deepseek-v4.1-flash`); any image/file vision → Flash. Never expose eco as a user-facing second model id.
2. **侧边模式** — open/toggle **only on 对话** (not 划词/设置); persist preference; popup still works.
3. **Live streaming** — smooth token append + stable cursor + progressive markdown (deepseek chat-demo quality); no full remount per chunk.
4. **File input** — accept image (and optional PDF text extract best-effort) in chat composer; vision path when image present.
5. *(5 skipped in Kyle list)*
6. **UI i18n** — at least 简体 / 繁體 / English for chrome UI strings; language in 设置; default follow browser.
7. **Brand name** — DeepSelect by CacheDeep everywhere user-facing.
8. **Fix toast** — shot 02: horizontal compact toast, never vertical/overflow off card.
9. **Chat history** — **session-based**: list/switch sessions, persist title+messages, new session; shown in 对话 + side panel. UI language switch re-renders immediately.
10. **Agent extras** — polish: denser side panel layout, stream cursor, error retry, Deep remaining on stream complete, keep compact chip / policy / features 1–8.

## Deliverables

- Flat zip `media/extension/cachedeep-chrome-selection-ai.zip` (+ artifacts), version bump
- Sidecar stream + eco route if needed (VPS deploy)
- Proofs under `media/extension/ux-loop2/`
- Ship note `internal/api131-extension-loop2-ship.md`

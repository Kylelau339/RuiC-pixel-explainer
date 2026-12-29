# DeepSelect by CacheDeep（Chrome MV3）

**DeepSelect** · CacheDeep 划词助手：选中网页文字 → 总结 / 翻译 / 解释；弹窗或 **侧边栏** 就当前页对话（真流式）。公开展示模型 `deepseek-v4.1-flash`（文本任务内部 eco；图片 → Flash）。

## v0.6.x

- **Store icon + listing (API-187 / v0.6.7):** DeepSelect B-stack mark (cream/coral/ink + selection cue) as 16/48/128 + Store 128; paste-ready listing `docs/deepselect-chrome-store-listing.md`; proof `media/extension/api187-store-icon-proof.png`.
- **Store desc + compact chat (API-186 / v0.6.6):** Web Store `description` ≤132; Chat tab drops fat sidebar promo (thin page line + text link); mode hint is toast-only (purge stuck `sidePanelBackHint`). Proofs `media/extension/api186-*`.
- **Sidebar toggle UX (API-185 / v0.6.5+):** remove dead「侧边模式」checkbox; popup/sidepanel text links + Settings **显示模式**; toolbar stays popup — Chrome has no `sidePanel.close()`.
- **Anti-abuse (API-177 / v0.6.2+):** sender origin gates for bind/session; prefs sanitize (no apiKey/endpoint); official host only; logout best-effort `/unbind`; sidecar soft_fp claim cap + bind Origin guard. See `docs/chrome-anti-abuse.md`.
- **Stream reliability (API-178):** soft-retry **502/503/504 once** on chat/划词 fetch; CacheDeep-friendly busy / disconnect errors (align API-174 soft 503); scrub eco model id + OD traces from client-facing errors/deltas; popup port disconnect keeps partial tokens or shows reconnect hint.
- **Smooth motion (API-176):** popup open / chip appear / stream caret; shared motion tokens; `prefers-reduced-motion` respected.
- **OD paper redesign (API-175 / v0.6.4):** warm `#efe7d2` paper + coral accent; Inter Tight / Playfair / Noto; brand-mark `C`; popup/sidepanel/chip/result match live cachedeep.com (no purple AI look). Default theme `light`.
- **Popup chip polish (API-179 / v0.6.4):** selection chip never covers highlight (edge-line place + overlap guard); `sidePanel.open` sync with `WINDOW_ID_CURRENT` fallback (no pre-await); content/popup i18n live apply; bind same-tab login poll. Proofs `media/extension/api179-*`.

## v0.5.2

- **Fix side panel:** open from popup click with cached `windowId` *before* any `await` (Chrome drops user gesture across storage/message awaits). Background `CD_OPEN_SIDE_PANEL` also opens before storage when `windowId` is provided.

## v0.5.1

- 侧边模式／打开侧边栏：**仅对话页**
- 会话历史：多会话列表 + 切换 + 新对话（popup／侧边栏）
- 流式：rAF 平滑追加、稳定光标、渐进 markdown
- 界面语言：设置立即重绘弹窗／侧边栏；持久化并在打开时应用

## v0.5.0

- 品牌：DeepSelect by CacheDeep  
- 侧边栏：`sidepanel.html`；仅「对话」页有「打开侧边栏／侧边模式」  
- 真 SSE 流式（划词结果卡 + 对话）  
- 对话附加图片／文本文件  
- UI 简体 / 繁體 / English  
- 收藏 toast 水平修复  
- 保留 v0.4：紧凑 chip、一键翻译、政策、快捷键、收藏、黑名单、邀请码  

## 加载

`chrome://extensions` → 开发者模式 → 加载本目录或 flat zip 根目录。

侧边栏：打开弹窗 → **对话** → **打开侧边栏**（设置页亦有入口）。侧边栏内点 **改回弹出窗口**（顶栏／对话／设置）回到工具栏弹窗；Chrome 无 `sidePanel.close()`，改回后点工具栏图标开弹窗，必要时再点侧边栏 ×。

## 产物

- `media/extension/cachedeep-chrome-selection-ai.zip`
- API-175 proofs：`media/extension/api175-*` · ship `internal/api175-chrome-od-redesign-ship.md`
- API-178 zip：`media/extension/api178-cachedeep-chrome-selection-ai.zip`
- 交付：`internal/api131-extension-loop2-ship.md` · `internal/api178-chrome-stream-ship.md`

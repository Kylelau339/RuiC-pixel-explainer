---
cursor:
  subagentId: "bc-6be592ee-bca6-5814-8685-af5a21dfe00c"
---

# API-92 控制台整頁閃爍／金鑰洗白 — 修復報告

更新：2026-11-17（UTC）· **已上線**

## 問題

Kyle 回報控制台**整頁**閃爍（非僅 API 金鑰卡片），伴隨金鑰列低對比白洗感。根因調查指向全域重繪，而非單一 CSS 色票。

## 根因

| 機制 | 影響 |
|------|------|
| `LIVE_REFRESH_MS=8000` 於總覽／數據／餘額呼叫完整 `render()` | 每 8 秒重寫 dash／keys／usage／credits／invite DOM |
| `renderCredits` → `mergeOrdersFromSidecar` → `withUser` → 再 `render()` | 背景同步反覆觸發全頁重繪迴圈 |
| `syncPendingOpcOrders` 內 `withUser` 忽略 `changed` | 即使訂單未變仍全頁 `render()` |
| `.cd-stagger-list > * { opacity: 0; animation… }` | 金鑰／邀請列表每次重建從透明淡入 → 視覺閃白 |
| 圖表／熱圖每次 `innerHTML` 重寫 | 即使已停用首次動畫，SVG 仍閃爍 |
| `setTab(hash)` 於每次 `render()` | 面板進入動畫有機會重觸 |
| 公告列 `renderAnnouncement` 於 lang MutationObserver 重套 | 可能重跑 `is-on` 滑入（次要） |

主題／語系 thrash：控制台已強制 light；非主因。雙層 lime 條為「頂部 announce + `data-cd-promo-band`」設計疊加，非 remount 閃爍本體。

## 修復

1. **Live poll → `paintLive()`**：只更新 dash／usage／credits（`hydrate:false`）與金鑰 meta（無 stagger），不再全頁 `render()`。
2. **`withUser(..., { quiet })`**：背景合併尊重 `quiet`／`return false`，打斷 credits 同步迴圈。
3. **訂單／用量／金鑰／圖表簽名**：內容未變則跳過 DOM 重寫。
4. **Stagger**：僅 `.cd-stagger-list.is-enter` 才 `opacity:0`；預設恆不透明。
5. **金鑰卡片對比**：加深邊框／chip 底／字色，緩解白洗。
6. **公告**：已 `is-on` 時不再重啟滑入。
7. **`setTab(..., { animate: false })`** 用於例行 paint。

## 上線

| 項目 | 值 |
|------|-----|
| Stamp | **`frontend-next-20261117-093508-api92b`**（前一版 `…-092840-api92`） |
| Symlink | `/opt/cachedeep/frontend-live` → 該 stamp |
| 方法 | 完整 Next `out/` → `deploy-vps.sh`（**27** 個 `volt/`，非 partial） |
| Cache-bust | `console-app.js`／`site-announce.js` `?v=api92-01`；`console.css` `?v=api92-02`（ghost 按鈕對比） |

## 驗證

- 實機 HTML 含 `api92-01`；`paintLive` 於 live bundle 存在。
- 總覽停留超過一輪 live tick：圖表 DOM 長度穩定（空態未重寫）。
- 截圖（無密鑰明文）：
  - `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api92-keys-after.png`
  - `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api92-overview-stable.png`

## 變更檔案

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/site-announce.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- 已 port／同步至 `internal/cachedeep-web/public/volt/*`

無 PR（本 Project 無 GitHub `repoUrl`；僅 Store + VPS）。未寫入任何密鑰。

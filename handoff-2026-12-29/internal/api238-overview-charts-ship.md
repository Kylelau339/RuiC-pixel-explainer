---
cursor:
  subagentId: "bc-a54dc69f-2c1f-5001-8795-f1a4cfdcfc93"
---

# API-238 — Console Overview 圖表準確度

Updated: 2026-12-03 23:40 Asia/Taipei · **LIVE**（FE overlay；未 merge PR）

## 症狀（Kyle）

| 區塊 | 看起來像 | 實際 KPI |
|------|----------|----------|
| Spend 近 7 日 | 貼近 0，最後一天才 ~6 Deep | 累計花費 ~363 Deep |
| Traffic | 今日呼叫 100；橘命中柱 ≈ 黑呼叫柱 | 命中率 47% |
| Heatmap | Jun–Nov 幾乎空，只一格晚近活動 | 累計呼叫 ~14k |

## 根因

1. **資料截斷（主因）**  
   Overview 的 Spend / Traffic / 熱圖只用 `GET /api/log/self` 第一頁；New API **硬上限 `page_size=100`**。忙日（如今日 4k+ 筆）只抽到最近 100 筆 → 今日呼叫被卡在 100、7 日花費只剩 ~5 Deep、熱圖只亮一格。  
   累計花費／累計呼叫來自 `user.used_quota` / `request_count`，所以 KPI 與圖表來源不一致。

2. **命中柱語意錯位**  
   橘柱用「有任何 `cache_tokens` 的呼叫次數」；幾乎每筆都有部分命中 → 柱高 ≈ 呼叫。旁邊 命中率 卻是 **token** 公式 `cache ÷ prompt` → 視覺與 47%/69% 對不起來。

## 修復

| 層 | 變更 |
|----|------|
| FE `console-api.js` | 新增 `fetchSelfQuotaData` → `GET /api/data/self`；`rollupQuotaDataByDay`；`mapSelfToConsoleUser(..., dailyStats)` 今日 KPI 優先用日彙總 |
| FE `console-app.js` | `refreshFromApi` 拉 quota_data 日彙總餵圖表／熱圖；usage table 仍用 log 近頁；Traffic 橘柱 = `calls × tokenHitRate` |
| FE api238b | （已撤）近頁 log 估 promptShare 會 clip 真實 cache → 命中率可被拉到 100% |
| FE api238c | 改回測量值：`cache_read / token_used`（略保守於 prompt-only，通常 &lt;1pp）；**不**估 prompt、不 clip |
| 部署 | Overlay `/opt/cachedeep/frontend-live`；`data-stamp=api238c`；`console-app.js?v=api238c` |

**未改** New API / sidecar schema；未 redesign UI。

## Deploy

| Item | Value |
|------|-------|
| Symlink | `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion`（**未改**） |
| Backup | `/opt/cachedeep/backups/api238-20261203T153417Z/` |
| Marker | `/opt/cachedeep/config/API238-OVERVIEW-CHARTS.txt` |
| Mirror | store `internal/cachedeep-web/{public,out}/` + `internal/frontend-template/` + repo `internal/cachedeep-web/public/` |

## Proof（after）

Smoke `api238p`（quota_data 自 kylelau340 複製驗證；拍完 **status=2** + 刪種子列）:

| 指標 | 值 |
|------|-----|
| 今日呼叫 | **4157**（不再卡 100） |
| 累計呼叫 | 14675 |
| 命中率 | **69%**（7 日 token） |
| 累計花費 | 381.94 Deep |
| Spend | 週三 ~89 / 週四 ~215 Deep 上升，非假尖峰 |
| Traffic | 橘柱明顯矮於黑柱（對齊 ~69%） |
| Heatmap | 11/17 起多日著色；Jun–Oct 空＝帳號真實無用量 |

| Artifact | Path |
|----------|------|
| Overview | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api238-overview-after.png` |
| Charts closeup | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api238-overview-charts-closeup.png` |
| Heatmap | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api238-heatmap-after.png` |
| Scroll video | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api238-overview-proof.mp4` |

## Before → After

| | Before | After |
|--|--------|--------|
| 今日呼叫 | ≤100（log 頁上限） | quota_data 全日 `count` |
| 近 7 日 Spend | 僅最近 ≤100 筆成本 | 全日 `quota` 加總 |
| 命中柱 | hit-call 數 ≈ 呼叫 | token 命中率 × 呼叫 |
| 熱圖 | 近 100 筆時間窗 | `/api/data/self` 全日 token |

## Notes

- Kyle 本人帳號請硬重新整理 console（`?v=api238`）即可；無需改密。
- 平均延遲仍來自近頁 logs（無 per-day latency 於 quota_data）— 超出本次準確度範圍。

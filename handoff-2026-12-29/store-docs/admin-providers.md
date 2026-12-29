# Admin · OpenDesign 供應商快照

Updated: 2026-11-23 (UTC) · API-148

## 鎖定

| 項目 | 值 |
|------|-----|
| 方案 | Go Plus（新帳折扣） |
| 月費 | **$14／月**；每月輪換新帳（官價約 $20） |
| Coding Plan 倍率 | Flash **0.5×**、Flash Eco **0.27×**（[OD model-credits](https://open-design.ai/model-credits/)） |
| Plus 7 日視窗 | **$74** Coding Plan credits（無 5 小時視窗） |
| 資料來源 | **截圖自動填入**（本站 `deepseek-v4.1-flash` 視覺）或手動貼上。無公開額度 API；不做爬取／不發明 API |

## 檔案與 API

| 項目 | 路徑 |
|------|------|
| JSON | `/opt/cachedeep/config/providers.json`（store 鏡像：`internal/config/providers.json`） |
| GET／PUT | `https://cachedeep.com/api/providers` |
| 截圖解析 | `POST /api/providers/parse-screenshot`（`dataUrl`／base64） |
| 倒數換算 | `POST /api/providers/parse-countdown`（如 `6d 1h`） |
| Helper | `GET /api/providers/helper?flashShare=0.7&ecoShare=0.3` |
| 授權 | `CD_SITE_ADMIN_TOKEN`（`X-CD-Admin-Token`／Bearer）**或** New API admin／root 工作階段 |

帳號欄位：`label`、`plan`、`monthlyUsdCost`、`periodEndsAt`、`codingRemainPct`（顯示＝快照基準 − 本地估耗）、`codingRemainPctBaseline`、`codingSnapshotAt`、`windowResetsAt`、`paygUsd`、`resetCards`、`windowBudgetCodingUsd`（預設 74）、`updatedAt`、`notes`。

視覺金鑰：sidecar 讀 `CD_PROVIDERS_CHAT_KEY`（可選）或回退 `CD_EXT_TRIAL_KEY`（已掛載）。從不把金鑰寫入 store／聊天。

## Admin UI

`/admin/#providers` → **供應商** 分頁：

- 上傳／貼上 OD 控制台截圖 → **解析截圖** 自動填入 %、倒數→`windowResetsAt`、PAYG、重置卡、方案
- 相對倒數欄（如 `6d 1h`）；% 更新時若視窗仍已到期 → **拒絕儲存**
- 表列顯示估耗後 % 與「快照 % · 估耗 pt」
- **成本對售價助手**：Flash／Eco 占比（相對助手，非 OD 官方面額）

## 本地 % 估耗（drain）

1. 截圖／手動儲存時寫入 `codingRemainPctBaseline` + `codingSnapshotAt`。
2. GET 時拉 New API consume logs（自 snapshot 起），以供應商面額 USD × 倍率計 Coding Plan 消耗：
   - Flash：`face × 0.5`
   - Eco：`face × 0.27`
3. `effectivePct = (budget×baseline/100 − codingBurn) / budget × 100`，`budget` 預設 **$74**（Plus 7 日）。
4. **缺什麼：** 無 OD 即時額度；不含非 CacheDeep 的 OD 用量、Coding Plan 用盡後的 PAYG、重置卡效果、他帳／他 workspace。

參考：[model-credits](https://open-design.ai/model-credits/) · [pricing](https://open-design.ai/pricing/)

## 如何使用

1. 開 Admin → 供應商 → 編輯帳號。
2. 貼上或選擇 OD Plus 控制台截圖 → **解析截圖** → 核對欄位 → **儲存快照**。
3. 之後表格 % 會隨本站上游用量緩慢下降；逾 36h 未重拍會提示校正。

## 與流量金鑰的分界（API-153）

本頁／`providers.json` **只做額度快照**。真實 OD inference key 與分流／failover 在 **New API channels**（見 [`od-multi-account-routing.md`](./od-multi-account-routing.md)）。不要把 channel key 寫進本 JSON。

## 相關

- Preferences：`preferences.md`（上游信用／倍率）
- Sidecar：`internal/opcpay-sidecar/lib/providers.js`、`providers-vision.js`
- 多帳路由：`docs/od-multi-account-routing.md`
- 船記：`internal/api148-od-screenshot-autofill-ship.md`
- 前案：`internal/api147-od-autotrack.md`

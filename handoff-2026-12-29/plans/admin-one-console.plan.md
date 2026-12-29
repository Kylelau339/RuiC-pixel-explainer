---
name: One CacheDeep admin console
overview: "Replace the current admin design, admin system, and console-based admin login with one new operator console. Customer console, payment, and /v1 contracts stay unchanged. Upstream quota stays an estimate from the last OpenDesign snapshot plus our consume logs, because OpenDesign has no public quota API. Build starts only after Kyle approves this plan."
todos:
  - id: kyle-approve
    content: "Kyle reviews and approves this plan before any admin rebuild or live admin change"
    status: pending
  - id: freeze-contracts
    content: "Inventory every live admin, sidecar, and New API admin call, and freeze the customer console, pay, and /v1 contracts that must keep working"
    status: pending
  - id: admin-login
    content: "Build a separate admin login that does not use the customer console, customer session, or customer captcha flow"
    status: pending
  - id: new-design-system
    content: "Design and build a new admin interface and a new admin application; do not restyle or extend the current admin pages"
    status: pending
  - id: one-shell
    content: "Make the new /admin/ the only operator console, and move channel, ratio, token, and log actions off the stock New API UI"
    status: pending
  - id: upstream-live-cost
    content: "Show each upstream account and future account pool with remaining estimate, drain, real cost, and a stale-snapshot warning, without scraping OpenDesign"
    status: pending
  - id: money
    content: "Add revenue, rail fees, upstream cost, and profit on one Finance view, using the locked Deep, OPCPay, and Stripe rates"
    status: pending
  - id: customers-orders
    content: "Put customers, members, orders, redeem codes, and invites in the same console, using the current ledger records"
    status: pending
  - id: models-network-status
    content: "Put model routing, speed, network, self-heal, and the real status probe in the same console, and allow adding a model or pool later"
    status: pending
  - id: price-promo
    content: "Put sell price, cache-hit promo, welcome Deep, campaigns, and announce settings in the same console without changing the locked public price copy"
    status: pending
  - id: compat-verify
    content: "Prove customer console, pay, and /v1 still work, admin login no longer goes through the customer console, and the stock New API UI is no longer required for daily operations"
    status: pending
---

# 一個管理後台

這份是計劃。你批准之前，不改後台、不上線、不合併兩個入口。

## 你不要的

- 不要現有管理後台的設計。新後台重新設計，不在舊頁面上改樣式。
- 不要現有管理後台的系統。新做一套管理應用，不在舊 Admin 頁和舊分頁上繼續堆。
- 不要再經客戶控制台登入管理後台。現在 `/admin/` 未登入時會叫你去 `/console/` 登入，這條路取消。

客戶控制台、付款、`/v1` 仍要繼續用。換掉的是管理端，不是把客戶正在用的帳本和接口推倒重來。New API 留在底下當帳本和閘道，你不用再登入它的後台。

## 現在的兩個後台

1. **CacheDeep Admin**：`https://cachedeep.com/admin/`。已有用戶、用量、供應商、營運、公告、財務、邀請、活動、通知、兌換碼、Vault。活動、通知、Vault 仍是 stub。登入要先走客戶控制台。
2. **New API 自帶後台**：只在 VPS `127.0.0.1:3001`。渠道、上游金鑰、倍率、令牌、原始日誌仍在這裡改。

客戶控制台 `/console/` 不是管理後台，這次不重做它的客戶介面。

## 目標

只留一個新的管理後台，地址仍是 `https://cachedeep.com/admin/`。

- 獨立管理登入。管理員帳號、管理階段、管理權限和客戶登入分開。
- 全新介面。總覽、上游、錢、客戶、訂單、模型、網絡、價格，按營運來排，不沿用舊分頁。
- 全新管理系統。舊 Admin 前端和舊管理流程不再當日常系統。
- New API 自帶後台退出日常操作。

你點名要有的，全部放進這一個後台：

- 上游帳號管理，以及之後新增的帳號池
- 成本、營收、利潤
- 客戶、會員、訂單
- 模型管理，以及之後新增的模型
- 速度、網絡、監察、狀態
- 價格設定、優惠設定

## 管理登入

- 打開 `/admin/` 就看到管理登入，不再跳去客戶控制台。
- 客戶帳號即使能登入控制台，也不能因此進入管理後台。
- 管理階段和管理操作分開記錄。
- 現有客戶登入、註冊、驗證碼流程不改。

## 不能改壞的契約

更新後，這些繼續可用，客戶端和其他腳本不用跟著改：

- 公開模型仍只有 `deepseek-v4.1-flash`
- `https://api.cachedeep.com/v1` 的請求、回應模型名、計費結果
- 客戶控制台登入、金鑰、用量、儲值、邀請
- 現有 `/api/pay*`、客戶側 `/api/user*`、`/api/status-history*`
- 售價鎖定：兩個時段都是官方一半；`model_ratio=0.15`、`completion_ratio=4`；賣價只動 `group_ratio`
- 公開文案不改鎖定句。詳細價錢仍只放文件

舊的管理接口在新後台穩定之前，可以留作內部讀取。新後台自己的管理接口可以新增。客戶用的接口不改路徑、不改欄位意思。

## 上游額度和真實成本

OpenDesign 沒有公開額度 API。計劃不爬它的控制台，也不假裝有即時官方餘額。

每個上游帳號顯示：

- 上次截圖或手貼的剩餘百分比、到期時間、方案成本
- 從那次快照之後，用我們自己的 consume logs 估算消耗
- Flash 成本按面額 × 0.5，Eco 按面額 × 0.27；Plus 視窗預算按已鎖定的 $74
- 估算剩餘、本時段已耗、對應售價、毛利
- 快照超過 36 小時、估算剩餘過低、渠道不可用時，後台標紅，並走已接通的警報信箱 `CacheDeep@outlook.com`

這是我們這邊的即時估算，不是 OpenDesign 官方餘額。帳號若在別處也被使用，估算會偏高，頁面上要寫明。

之後新增帳號池時，用同一套欄位：池、帳號、渠道、倍率、快照、估算剩餘、成本。不為新池再開一個後台。

## 錢

財務頁同一屏看到：

- 訂單實收，分 OPCPay 和 Stripe
- OPCPay 成本按實收 1%
- Stripe 成本按港幣實收 3.4%
- 上游成本按上面的面額 × 倍率
- 利潤 = 實收 − 支付成本 − 上游成本

1 Deep = 0.1 USD。後台內部可以看美元帳本；對客戶的控制台仍只顯示 Deep。

## 新後台裡的頁

| 頁 | 內容 |
|---|---|
| 總覽 | 真實探測狀態、今日營收、今日上游成本、今日利潤、哪個帳號快沒額度 |
| 上游 | 帳號、池、渠道、啟用、故障轉移、估算剩餘、快照 |
| 成本與營收 | 成本、手續費、淨利、快取命中 |
| 客戶與會員 | 用戶、餘額、狀態、用量 |
| 訂單 | OPCPay、Stripe、兌換、退款狀態 |
| 模型 | 公開模型、內部路由、之後新增的模型 |
| 速度與網絡 | 延遲、錯誤、自癒、真實狀態探測 |
| 價格與優惠 | 售價倍率、快取命中優惠、Welcome Deep、活動、公告、邀請、兌換碼 |

活動、通知要在新系統裡做成能用。做不到的，頁面上直接寫未完成。

## 做法

1. 先凍結客戶側和付款接口清單。
2. 先做獨立管理登入和新介面骨架。
3. 新系統讀同一批 live 帳本資料。舊 Admin 在切換前暫時留著，只作對照。
4. 把 New API 後台裡日常要做的渠道、倍率、日誌，做進新後台。
5. 每一頁用同一筆 live 資料核對。
6. 客戶控制台和 `/v1` 回歸通過後，才停用舊 Admin 和 New API 自帶後台的日常入口。New API 本機後台只留作最後手段。

上線要你另外點頭。這份計劃批准只代表可以開始做，不代表直接改正式站。

## 不做

- 不沿用舊 Admin 的設計和舊管理系統
- 不讓管理登入再走客戶控制台
- 不把 New API 改寫成另一套客戶帳本
- 不為新模型或新帳號池再開第二個後台
- 不爬 OpenDesign 來做假的官方餘額
- 不改客戶正在用的 `/v1` 和付款接口

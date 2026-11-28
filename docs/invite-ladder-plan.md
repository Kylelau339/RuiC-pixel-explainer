# 邀請階梯計畫（Invite Ladder）

**狀態：** 僅計畫，**不得實作／部署**，直至 Kyle 勾選文末決策清單並確認開工。  
**任務：** API-198 · 2026-11-28（Asia/Taipei）  
**需求來源（權威）：** [`internal/api198-invite-ladder-requirements.md`](../internal/api198-invite-ladder-requirements.md)  
**前序選項稿：** [`invite-growth-redesign.md`](./invite-growth-redesign.md)（Kyle 已鎖定階梯方向；以本檔＋需求檔為準）

單位與偏好：`1 Deep = $0.1`；儲值包 CNY SKU 不變（30→¥20、50→¥33.5…）；公開／控制台文案為**書面語**；禁止 Admin 術語外洩。

---

## 0. 與現況對照（一句話）

今日 sidecar 在 `settlePaid` 以 **paid ≥50** 發：邀請人**命中換存卡**、被邀請人 **+5**、帳戶首充 **+10**；邀請關係靠 New API `aff_code`／`inviter_id`；控制台 Invite 顯示好友列表＋卡架＋收益。  
本計畫改為：**成功門檻 ≥30**、**雙方各 +5**、**3／5／10 階梯 +10／+20／+50**、控制台**僅三欄**；架構上先在 `internal/opcpay-sidecar` **疊加**，再視需要拆服務。

---

## 1. 業務規則（硬性，原文對齊）

| # | 規則 |
|---|------|
| **1** | 每成功邀請 **1** 位好友，且該好友**首充 ≥30 Deep**，邀請人 **+5 Deep**、對方 **+5 Deep**。 |
| **2** | 累計成功邀請 **3／5／10** 人時，邀請人再各獲階梯獎勵：**+10／+20／+50 Deep**。階梯與每好友獎勵**可疊加**；**每階只觸發一次**。 |
| **3** | 「成功」＝被邀請人完成**首次充值 ≥30 Deep**，且支付成功、**非退款**、**非風控撤銷**、**非測試／內部帳號**。 |
| **4** | 控制台**只顯示三項**：已成功人數、下一階還差幾人、一鍵複製邀請連結。不得顯示排行榜、邀請明細、獎勵流水、海報等。 |
| **5** | 邀請連結由**服務端生成**；邀請碼**高熵隨機、不可枚舉**；前端不得拼接或篡改獎勵參數。 |
| **6** | 所有獎勵發放必須**冪等**；重複回調／重試／併發不得重複發獎；退款／撤銷須依帳本**回滾或凍結**對應獎勵。 |

### 1.1 衍生計算（鎖定解讀）

| 項目 | 解讀 |
|------|------|
| 首充門檻 | 被邀請人 **OPCPay + Stripe** 累計 `paidCumulativeDeep` **首次跨越 ≥30**（與現有 helper 同義，門檻由 50→30） |
| 不計入 | welcome 1.5、`FEIYU6767` 5、共用兌換／New API topup redeem、本機制發出的獎勵 Deep |
| 每好友冪等鍵 | 邀請人：`invite_success_inviter:<inviteeId>`（+5）；被邀請人：`invite_success_invitee:<inviteeId>`（+5） |
| 階梯冪等鍵 | `invite_tier:<inviterId>:3`／`:5`／`:10` |
| 階梯計數 | 僅計「成功」資格事件且狀態仍有效（未因退款／風控撤銷而作廢） |
| 疊加示例 | 第 3 位成功好友結算時：該好友路徑 +5（邀請人）+ 階梯 +10 → 邀請人單次路徑面值 **15 Deep**；被邀請人仍只拿該好友的 +5 |
| 有機首充 +10 | 現有 `first_topup_bonus`（≥50、+10）**預設保留**，與邀請路徑獨立；門檻仍為 50（見決策清單若需對齊） |
| 命中換存卡 | **不在規則 1–6 內**；預設新授予關閉或並行，由決策清單勾選 |
| `FEIYU6767` | 維持 ops／KOL 註冊加贈；**不**建立 `inviter_id`、不計入成功人數 |

### 1.2 書面語（控制台可見，極短）

- 標題建議：「邀請好友」  
- 輔助一句（可放在三欄上方，不算第四「資料欄」）：「好友首次儲值滿 30 Deep，雙方各獲 5 Deep；累計 3／5／10 人另有階梯獎勵。」  
- 複製連結成功：「已複製邀請連結」；失敗：「複製失敗，請手動選取連結。」  
- 「同步中」：僅替換數字區文案，不展開明細。

---

## 2. 目標架構（需求服務）與 CacheDeep 現況映射

| 需求服務 | 職責 | 現況（sidecar / New API） | 疊加策略 |
|----------|------|---------------------------|----------|
| **API Gateway** | 鑑權、限流、防重放、參數校驗、敏感隔離 | Caddy → `/api/pay/*`、`/api/auth/*`；session／Turnstile／拼圖已有 | Phase 1：沿用 Caddy＋sidecar 中介；Phase 2：統一邀請路由前綴與限流表 |
| **邀請服務** | 碼生成、關係綁定、成功人數、階梯進度、摘要查詢 | New API `aff_code`＋`inviter_id`；`GET /api/pay/invitees`、`invite-program` | Phase 1：sidecar 新模組 `lib/invite-ladder.js`＋摘要 API；碼短期仍可複用 aff，中期改高熵自管碼 |
| **支付回調服務** | 驗簽、訂單校驗、冪等、退款事件 | OPCPay `transactionQuery`／Stripe webhook → `settlePaid`；**幾乎無退款回滾獎勵** | Phase 1：資格判定掛在 `settlePaid` 之後；Phase 2：退款／撤銷監聽＋帳本沖正 |
| **獎勵帳本** | 只記流水、冪等鍵、狀態、沖正 | `credits.json` `creditedKeys`＋`appendOrder`；命中卡在 `free-cards.json` | Phase 1：擴充 ledger 狀態機（posted／frozen／reversed）；禁止客戶端直調 |
| **風控服務** | 自邀、同設備／IP／支付工具、批量註冊、枚舉 | 註冊 captcha、IP 限流、Gmail/`+tag` normalize；**無完整關聯圖** | Phase 1：規則引擎（同 uid／同支付指紋拒絕）；Phase 2：獨立 risk 決策表＋延遲發獎 |
| **訊息佇列＋Outbox** | 異步資格／發獎、退避、死信 | **無 MQ**；`settlePaid` 內同步發獎 | Phase 1：本地 Outbox JSON／SQLite＋定時掃描；Phase 3：可換 Redis／NATS |
| **對帳任務** | T+1 支付×資格×流水×階梯 | 無系統化對帳 | Phase 2：cron 腳本＋Admin 告警 |
| **管理後台** | 查詢／補償分離、審計 | `admin.html`＋admin-gate；Finance／promo 已有 | Phase 2：邀請補償 API＋審計日誌；查詢權≠補償權 |

```text
[Console] --session--> [Caddy/API] --> [Invite summary/bind]
                              |
[OPCPay/Stripe] --> verify --> [settlePaid] --Outbox--> [Qualify] --> [Reward ledger] --> [creditNewApiDeep]
                              |                              ^
                              +---- refund/risk revoke -------+
```

---

## 3. 資料模型（邏輯；Phase 1 可先 JSON／單檔，介面穩定後再 DDL）

| 實體 | 關鍵欄位 | 約束 |
|------|----------|------|
| `invite_code` | `code`, `owner_user_id`, `created_at`, `status`, `entropy_version` | code 唯一；高熵（建議 ≥128 bit 隨機，展示可做短碼映射）；不可序列猜測 |
| `invite_relation` | `invitee_id`, `inviter_id`, `code_id`, `bound_at`, `bind_source`, `status` | **`invitee_id` 唯一**；一生僅一邀請人；禁止自邀 |
| `qualification_event` | `id`, `invitee_id`, `inviter_id`, `order_id`, `paid_deep_at_event`, `at`, `status` | status：`qualified`／`revoked`／`frozen`；成功人數＝`qualified` 計數 |
| `reward_ledger` | `id`, `user_id`, `amount_deep`, `reason`, `relation_id`, `qualification_id`, `idempotency_key`, `status`, `created_at` | status：`pending`／`posted`／`failed`／`frozen`／`reversed`；**只記流水**，餘額變更另呼叫 New API |
| `tier_progress` | `inviter_id`, `success_count`, `tier_3_at`, `tier_5_at`, `tier_10_at` | 每階時間戳非空＝已觸發；與 ledger 鍵雙重冪等 |
| `idempotency_key` | `key`, `response_hash`, `created_at` | 支付 settle、bind、補償共用命名空間前綴 |
| `outbox_event` | `id`, `type`, `payload`, `status`, `attempts`, `next_run_at`, `last_error` | `pending`／`done`／`dead` |
| `risk_decision` | `id`, `subject`, `action`, `score`, `reasons[]`, `at` | bind／qualify／payout 前可掛 |
| `audit_log` | `actor`, `action`, `target`, `before`, `after`, `at` | 補償必寫；脫敏 |

### 3.1 綁定／解綁／補綁（須在開工前由決策清單定案）

| 議題 | 計畫預設（可被 Kyle 改） |
|------|--------------------------|
| 綁定時機 | **僅註冊時**帶碼或註冊後短窗（見決策：即時／24h／首次儲值前） |
| 補綁 | 若已存在 `invite_relation` → 拒絕；若已 `qualified` → **禁止**改綁 |
| 解綁 | 使用者自助**不可解綁**；僅風控／Admin 將 relation 標 `revoked`（不開新綁） |
| 與 New API | Phase 1 仍寫入／讀取 `inviter_id`；Phase 2 以 sidecar `invite_relation` 為權威，New API 僅相容 |

---

## 4. API 契約

路徑建議掛在現有 pay／auth 旁（Phase 1：`/api/pay/invite/*`）；對外文件可用簡寫 `/invite/*`。

### 4.1 `GET /api/pay/invite/summary`（本人 session）

**回應（僅此業務欄位 + 狀態）：**

```json
{
  "ok": true,
  "success_count": 2,
  "next_tier_remaining": 1,
  "invite_link": "https://cachedeep.com/console/?invite=<server_token>",
  "sync_state": "ready"
}
```

| 欄位 | 含義 |
|------|------|
| `success_count` | 已成功人數（規則 3） |
| `next_tier_remaining` | 距下一階人數；已滿 10 則 `0`（或 `null`＋文案「已達最高階」——仍只佔同一欄位語義） |
| `invite_link` | 服務端生成完整 HTTPS 連結 |
| `sync_state` | `ready`／`syncing`／`error`（UI 狀態用，非第四業務欄） |

禁止回傳：好友列表、ledger、卡、排行、獎勵明細。

### 4.2 `POST /api/pay/invite/bind`

- 登入態；限流；captcha／風控；body 僅 `{ "code" }` 或 server token  
- 冪等：同一使用者重複綁同一碼 → `already`  
- 校驗：碼存在、非自邀、未綁定、未過綁定窗、風控通過  
- **不**接受金額、獎勵參數

### 4.3 支付成功／退款（內部）

- 沿用現有 OPCPay／Stripe 入口；驗簽、金額以服務端訂單為準  
- 成功：事務內（或等效檔案鎖）寫 `qualification_event`（若跨越 ≥30）＋ `outbox_event`  
- 退款：寫入撤銷事件 → 資格 `revoked` → ledger `frozen`／`reversed` → 階梯計數重算（已發階梯若計數跌破則凍結對應階梯獎勵，見 §6）

### 4.4 管理補償

- `POST /api/pay/admin/invite/compensate`：RBAC＋二次確認＋`audit_log`  
- `GET` 查詢與 `POST` 補償**分權**  
- 僅授權 Admin（現有 admin-gate role≥10 可作 Phase 1）

### 4.5 既有 API 處置

| 現有 | 處置 |
|------|------|
| `GET /api/pay/invitees` | 控制台**停用**於 Invite 頁；Admin／對帳可保留 |
| `GET/PUT /api/pay/invite-program` | 擴充：`successMinDeep=30`、per-friend 5／5、tiers、`hitCardEnabled`、`rewardsEnabled` |
| `GET /api/pay/free-cards` | 若關閉新命中卡：Invite 頁不鏈；既有卡仍可在他處或設定啟用 |
| `settlePaid` 內同步 grant | 改為寫資格＋Outbox；或 Phase 1 同步發獎但共用冪等鍵（見 §8） |

---

## 5. 防濫用／防滲透（對齊需求）

| 層 | 措施 |
|----|------|
| 鑑權／越權 | summary／bind 僅本人；禁止用他人 `user_id` 查邀請 |
| 邀請碼 | 高熵；綁定限頻；失敗計數＋冷卻；防枚舉 |
| 支付 | 回調驗簽、timestamp／nonce、金額以服務端為準；頁面 return ≠ 成功（現況已強調） |
| 自邀／團伙 | 同 New API uid、正規化電郵、同支付工具指紋、同設備／IP 短窗多註冊 → risk reject 或延遲發獎 |
| 注入／前端 | 參數白名單；無開放重定向；連結域名僅 `cachedeep.com`／`www` |
| 密鑰 | 支付／Admin token 不進前端、不進日誌；日誌脫敏 |
| 帳本 | 無客戶端「領獎」API；僅服務端 posted |
| 預算熔斷 | 日／周發獎 Deep 上限；超限暫停**發獎**、不擋支付；告警 |
| 其他 | 新帳號冷卻（可選）、單日成功邀請上限、歷史退款率特徵、黑名單；人工審核 SLA＋誤殺申訴 |
| 既有 | 保留 captcha、OTP／註冊 IP 限流、Gmail/`+tag` normalize（[`anti-abuse-signup.md`](./anti-abuse-signup.md)） |

---

## 6. Fallback 分級

| 故障 | 行為 |
|------|------|
| 風控不可用 | 綁定：待審核或拒絕高風險；**支付不阻塞**；獎勵延遲至風控恢復 |
| 支付回調失敗 | 冪等重試＋既有 `settle-recover`＋對帳補單；不重複發獎 |
| MQ／Outbox 消費者掛 | Outbox 落庫；定時掃描；死信告警 |
| 獎勵發放失敗（New API credit） | 不回滾首充入帳；ledger `failed`／補償隊列；summary `sync_state=syncing` |
| 快取不可用 | summary 讀主存（JSON／DB）；關鍵路徑不讀陳舊快取 |
| 第三方不可用 | 熔斷；`rewardsEnabled=false` 關閉發獎，保留關係與事件，恢復後補發 |
| 發布 | 功能開關＋灰度；回滾＝關發獎、不丟事件；人工對帳補償 |

### 6.1 退款／撤銷與階梯（規則 6）

1. 標記對應 `qualification_event=revoked`。  
2. 每好友雙方 +5：ledger `reversed` 或 `frozen`（New API 扣回若支援；否則凍結不可用額度／標記欠帳——**CacheDeep 現況扣回能力有限，見決策與 §7**）。  
3. 重算 `success_count`；若跌破 3／5／10，對已 `posted` 階梯獎執行凍結／沖正，**禁止**因後續新人「自動補洞」重複觸發同階（每階一生一次）。  
4. 支付主流程與錢包入帳錯誤不在此自動重放。

---

## 7. CacheDeep／API 中轉特有風險

| 風險 | 計畫對策 |
|------|----------|
| 獎勵 Deep 不可提現 | 協議與書面語寫明「僅限平台額度」；**是否過期／可否轉贈** → 決策清單 |
| 用獎勵刷上游 | API Key 創建限額＋異常用量／RPM 已有聯防；獎勵帳戶可標 `group` 或加強監控 |
| 上游故障 | 計費與發獎解耦；**僅支付 settle 成功後**才合格，不因上游 5xx 提前合格 |
| 充值異步 | 維持「查單 PAID／webhook completed 才 settle」；禁止前端「已付款」樂觀發獎 |
| 密鑰輪換 | OPCPay／Stripe webhook 密鑰輪換 runbook；回調 URL／IP 白名單 |
| 命中卡雙軌 | 若保留卡：與 Deep 階梯成本疊加；建議決策關閉**新**卡授予，舊卡用盡 |
| JSON 單檔併發 | Phase 1 以檔案鎖／原子 rename；階梯併發測必過；Phase 2 遷 SQLite／Postgres |

---

## 8. 分階段交付（對現況可落地）

### Phase 1 — Sidecar 疊加（建議首發）

**可直接疊加：**

- `paidCumulativeDeep`、`crossesPaidThreshold`（門檻改 **30**）  
- `settlePaid` 掛鉤（今日 `grantOnFirstTopup`／`grantInviteeFirstTopupReward`／`grantFirstTopupBonus`）  
- `creditNewApiDeep`＋`creditedKeys` 冪等  
- Session 鑑權、`settle-recover`  
- 控制台 Invite 頁改為**三欄**＋連結複製  

**本相新增（仍在 `internal/opcpay-sidecar`）：**

- `lib/invite-ladder.js`：成功判定、每好友雙 +5、階梯 3／5／10、`tier_progress`  
- `lib/invite-outbox.js`：本地 outbox＋掃描（可先同步發獎但寫 outbox 審計）  
- `GET .../invite/summary`；可選 `POST .../invite/bind`  
- `invite-program.json`：新門檻與階梯表、`hitCardEnabled`、`rewardsEnabled`、預算熔斷計數  
- 停用 Invite 頁對 `invitees`／卡架／流水的依賴  

**刻意不做（Phase 1）：** 真 MQ、完整關聯圖譜、自動 New API 扣回（退款先 **freeze＋人工**）。

### Phase 2 — 帳本／退款／對帳／Admin

- `reward_ledger` 狀態機完整化；退款事件；T+1 對帳；補償 API＋審計  
- 風控決策持久化；日成功邀請上限；預算熔斷自動化  
- 邀請碼高熵自管（若 Phase 1 仍用 aff）  

### Phase 3 — 服務拆分（僅當量級需要）

- 獨立邀請服務、風控服務、MQ；Gateway 策略集中  
- DDL／真正 DB；混沌與灰度手冊齊備  

### 與舊獎勵遷移

| 舊機制 | Phase 1 建議 |
|--------|----------------|
| 命中卡 `invite-card:*` | `hitCardEnabled=false` 停止**新**發；舊卡生命週期不變 |
| `invitee_first_topup` ≥50 +5 | 改為成功 ≥30 的 `invite_success_invitee` +5（新鍵；舊鍵不回填） |
| 邀請人無 Deep | 新增 `invite_success_inviter` +5 |
| `first_topup_bonus` ≥50 +10 | 預設保留 |
| 無階梯 | 新增 tier keys |

**無歷史成功人數回填**（與 API-118／119 一致），除非 Kyle 另行要求。

---

## 9. 控制台 UI（僅三項 + 狀態）

### 9.1 常駐三項

1. **已成功人數** — `success_count`  
2. **下一階還差幾人** — `next_tier_remaining`（已滿則顯示「已達最高階」於同槽）  
3. **一鍵複製邀請連結** — 按鈕；連結由 API 下發，前端不拼獎勵參數  

### 9.2 UI 狀態（不增加業務欄）

| 狀態 | 行為 |
|------|------|
| 載入中 | 三槽骨架／「載入中」 |
| 無邀請碼／連結失效 | 複製鈕停用；提示重新整理或聯絡客服 |
| 複製失敗 | 書面語提示手動複製 |
| 同步中 | 數字區顯示「同步中」；**不**展開流水 |
| 無權限 | 未登入／session 失效 → 既有登入牆 |
| 錯誤重試 | 摘要載入失敗 →「載入失敗，請重試」 |

移除／藏於 Invite 頁：好友列表、命中卡架、收益合計、排行、海報、催儲值長文案（規則 4）。  
Credits 訂單列仍可出現獎勵入帳（屬儲值頁，非 Invite 三欄）。

---

## 10. 可觀測與運營

| 類 | 內容 |
|----|------|
| SLO | summary P99 延遲；回調→資格延遲；發獎成功率 |
| 告警 | 死信數、對帳差異、風控攔截率突增、階梯異常（短時多階）、預算消耗 |
| 開關 | `rewardsEnabled`、`hitCardEnabled`、灰度百分比 |
| 演練 | 回滾關獎、併發同好友、對帳、混沌（Outbox／New API 5xx） |

監控指標：成功人數、階梯觸發數、發獎失敗率、風控攔截率、回調延遲、死信、對帳差異。

---

## 11. 測試與交付清單

**必測：** 重複支付回調、併發同好友首充、階梯臨界併發（第 3 人雙請求）、退款回滾／凍結、自邀、邀請碼枚舉、越權 summary、限流、故障注入（New API credit fail）、對帳差異、`FEIYU6767` 不計成功、welcome／redeem 不達標、30 包一次達標、先 無達標再累計跨 30。

**交付物（實作波次）：** 本計畫、架構圖、（Phase 2）DDL、API 契約、風控規則表、Fallback 矩陣、測試報告、監控告警、灰度與回滾手冊。

---

## 12. 合規與隱私（摘要）

- 邀請通知需符合既有隱私政策；日誌脫敏；審計保留期另定。  
- 使用者刪除 vs 邀請關係：預設**保留匿名化 relation** 以維持帳本完整（決策可改）。  
- 用戶協議載明禁止自邀／刷邀請及處置（停權、撤獎、凍結）。

---

## 13. Kyle 決策清單（開工前勾選）

請回覆下列三項（及可選項）；未勾選則實作停於本計畫。

| # | 決策 | 選項 |
|---|------|------|
| **D1** | **綁定時機** | □ 僅註冊當下　□ 註冊後 24h 內可補綁　□ 首次儲值前皆可綁　□ 其他：________ |
| **D2** | **獎勵 Deep 是否過期** | □ 永不過期　□ 獲得後 N 天過期（N=____）　□ 不可轉贈（預設）／□ 可轉贈 |
| **D3** | **命中換存卡新授予** | □ **關閉**新 `invite-card`（建議）　□ 與階梯並行保留 ≥30 或 ≥50 發卡　□ 僅舊邏輯 ≥50 過渡期 |

**建議預設（若只回「按建議」）：** D1 僅註冊當下；D2 永不過期＋不可轉贈；D3 關閉新命中卡。

**可選確認：**

- □ 有機首充 +10（≥50）保留  
- □ 無歷史成功回填  
- □ Phase 1 退款先凍結＋人工，不做自動 New API 扣回  
- □ 單日成功邀請上限 = ____（建議 5）  
- □ 綁定窗／新帳號冷卻 = ____  

---

## 14. 明確非目標（本計畫）

- 此刻不寫業務程式、不改 VPS、不開 PR 實作。  
- 不恢復 Invite 頁好友明細／排行／海報。  
- 不以 `FEIYU6767` 冒充使用者邀請關係。  
- 不把歡迎額度計入「首充成功」。

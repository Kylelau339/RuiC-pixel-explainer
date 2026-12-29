# CacheDeep 本地開發交接

日期：2026-12-29（Asia/Taipei）  
對象：Kyle，改在這台 Windows 本機繼續開發  
本機 checkout：`D:\CacheDeep\RuiC-pixel-explainer\RuiC-pixel-explainer`  
本文件只記錄路徑、檔名、公開網址與已核對的行為。任何密碼、權杖、TOTP 種子、裝置碼、金鑰值都不寫在這裡。

這個資料夾是在提交 `964640a` 加入的。之後的提交只修正了 `HANDOFF.md`。沒有部署，也沒有改動線上 VPS。

---

## 1. 先讀這幾份

1. 本文件 `HANDOFF.md`
2. `INDEX.md`：本資料夾裡每一份複製檔
3. `preferences.md`：專案鎖定決策
4. `checks/eco-auto-routing-ship.md`：今天上線的 Eco 路由與複核修正
5. `checks/eco-1214-and-plan-windows.md`：Go / Plus、5 小時窗、倍率
6. `store-docs/vps-live.md`、`store-docs/deploy-handoff.md`：主機與部署
7. `repo-ops/admin-console-README.md`、`repo-ops/routing-proxy-README.md`：本機測試與上線步驟

內部筆記在 `handoff-2026-12-29\internal`。

注意：`main` 上的 `internal/routing-proxy/README.md` 仍寫「vision 走公開 Flash」。今天上線後，圖片請求已改走 Eco。以 `checks/eco-auto-routing-ship.md` 與未合併的 PR #57 為準。

交接資料夾是在提交 `964640a` 加入 `main` 的。之後的提交只修正了 `HANDOFF.md`。服務程式仍停在 PR #53 之後的狀態。線上已疊了 #54–#57 的部分檔案，但這四個 PR 都還沒合併。`main` 上的服務程式不等於線上程式。

---

## 2. 什麼在線上

產品是對外販售的 DeepSeek Flash 轉發：New API（渠道、權杖、OpenAI 相容 `/v1`）加上 CacheDeep 自己的行銷站、客戶控制台與營運台。

2026-12-29 當日已確認：

- 網站、文件、控制台、狀態頁公開兩個模型：`deepseek-v4.1-flash`、`kimi-k3.2-flash`
- `GET https://api.cachedeep.com/v1/models` 只列出這兩個公開 id（當日 17:01–17:17 Asia/Taipei 探測）
- Eco 自動路由已在 VPS 上生效，程式在 PR #57，尚未合併
- 營運台在 `https://admin.cachedeep.com/admin/`，登入頁已有「獨立營運帳號」與「獲授權電郵收取驗證碼」
- 狀態頁 `https://cachedeep.com/status/` 顯示兩個公開模型，並可選每 10 分鐘或每小時重新讀取
- OpenDesign 渠道 1、2、4、5、6 在用；沒有渠道 3 作為獨立上游帳號。Kimi 走各來源渠道的 `cd-kimi-<id>` 複製渠道
- 當日 16:42 Asia/Taipei 之後，渠道對應已改成：只有公開 Flash 對到 `deepseek-v4.1-flash-1214`；Eco 不再被改寫成 1214
- 通行證計價檔 `pass-engine.json` 的 `eco_served_by_1214` 為 false，Eco 按 0.27× 計成本

當日 17:17 Asia/Taipei 仍未修好的線上行為：

- `/v1/responses` 與 `/v1/messages` 對客戶仍回 503
- 原因：進階自訂渠道的 `advanced_routes` 只列了 `/v1/chat/completions`，New API 認為那些路徑沒有可用渠道
- 路由代理已經能為這兩條路徑選對模型，但渠道路徑清單當天沒有改

較早文件裡的過時說法，不要當成現況：

- `store-docs/backend-runbook.md` 開頭仍寫「尚未購買域名/VPS」、公開模型 `deepseek-flash`
- `store-docs/deploy-handoff.md` 寫 Debian 12、Postgres、Redis；`store-docs/vps-live.md` 寫 Debian 13，且生產仍是 SQLite `one-api.db`
- `store-docs/vps-live.md` 的控制台網址仍寫 `https://cachedeep.com/console.html`
- 這些是歷史交接，部署前以線上主機與本文件為準

---

## 3. 主機與網址

| 項目 | 值 |
| --- | --- |
| 網域 | `cachedeep.com`，DNS 在 Cloudflare |
| `@` / `www` | 橙雲 |
| `api` | 灰雲，直連 VPS |
| VPS | 野草云 LucidaCloud 香港，IPv4 `83.229.125.201` |
| SSH | 從這台電腦直接 `ssh` 到該 IPv4。不要開埠加速，也不要把管理埠綁到 `0.0.0.0` |
| 網站 | https://cachedeep.com |
| www | https://www.cachedeep.com |
| 客戶控制台 | https://cachedeep.com/console/ |
| API Base URL | https://api.cachedeep.com/v1 |
| 文件 | https://cachedeep.com/docs/ |
| 價格 | https://cachedeep.com/pricing/ |
| 狀態 | https://cachedeep.com/status/ |
| 營運台 | https://admin.cachedeep.com/admin/ |
| 付款 | https://cachedeep.com/api/pay/* 與 https://api.cachedeep.com/pay/* |
| Stripe webhook | https://cachedeep.com/api/stripe/webhook |
| 人工聯絡 | `CacheDeep@outlook.com` |
| 事務信寄件 | `CacheDeep <noreply@cachedeep.com>`（Resend） |
| GTM | `GTM-M3LJ8TJK` |
| 上游推理 | `https://amr-link.open-design.ai` |
| 公開倍率頁 | https://open-design.ai/zh/model-credits/ 與 https://open-design.ai/pricing/plans.json |

`https://api.cachedeep.com` 不是 New API 管理介面。公開 Caddy 只放行 `/v1`、`/pay`、`/api`，其他路徑 403 是設計如此。

New API 原廠管理介面只走 SSH 隧道，綁在本機迴路：

```powershell
ssh -L 3001:127.0.0.1:3001 root@83.229.125.201
```

然後只開 `http://127.0.0.1:3001`。隧道不要綁 `0.0.0.0`，也不要為它開防火牆。日常營運走客戶控制台與營運台，不要把原廠 Admin SPA 公開出去。

不要把正式站的 Admin BFF 預設成 `http://localhost:8787`。

---

## 4. 倉庫與未合併 PR

- GitHub：https://github.com/Kylelau339/RuiC-pixel-explainer
- 遠端：`origin`
- 預設分支：`main`
- 本機 checkout：`D:\CacheDeep\RuiC-pixel-explainer\RuiC-pixel-explainer`
- 交接資料夾在提交 `964640a` 加入。之後的提交只修正了 `HANDOFF.md`。

下列四個 PR 在 2026-12-29 查詢時都是 **open、未合併**。其中一部分已經部署到 VPS，所以「線上在跑」和「已進 main」不是同一件事。合併前先 diff 線上檔案，不要用單一功能分支整棵覆蓋。

| PR | 標題 | 分支 | 頭提交 | 狀態 |
| --- | --- | --- | --- | --- |
| [#54](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/54) | Allow owner email login with a one-time code | `cursor/admin-email-login-53d5` | `229a6cc` | open，可合併 |
| [#55](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/55) | Add sequential OpenDesign connect for remaining accounts | `cursor/od-channel-connect-f9e6` | `e5ddfde` | open，可合併 |
| [#56](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/56) | Fix OpenDesign login TLS and add status check interval | `cursor/od-login-status-96ff` | `8fe9add` | open，可合併 |
| [#57](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/57) | Route easy and image DeepSeek tasks to Eco | `cursor/eco-auto-routing-1e79` | `45047e4` | open，可合併 |

各 PR 對本地開發的意義：

- **#54**：營運台為單一獲授權擁有者電郵加上一次性驗證碼登入。驗證後設定密碼；若尚未綁定驗證器，同一頁完成綁定。之後仍可用使用者名稱、密碼與 TOTP。使用者名稱登入與 TOTP 都保留。測試：`admin-console` 的 `npm test`。PR 說明寫當時營運台已部署，登入頁提供註冊腳本。
- **#55**：上游頁「依序連接剩餘帳號」。帳號卡片與登入對話框標題帶渠道編號，因為渠道 5 與 6 的標籤曾經相同。不改渠道金鑰、路由或 New API 渠道設定。每個 OpenDesign 帳號仍要由該帳號自己核准裝置登入。
- **#56**：營運台映像補上 CA 憑證，否則 Vela 無法驗證 OpenDesign TLS，登入會變成 `login_unavailable`。狀態頁可選 10 分鐘或 1 小時探測間隔。部署說明寫明：線上營運台已有未合併的電郵登入與依序連接檔，只能覆蓋這個分支改過的檔，並重建映像，不要用這個分支整棵替換線上營運台。
- **#57**：今天的 Eco 自動路由。已部署，PR 說明寫明不合併。細節見第 6 節。

本機要看未合併程式：

```powershell
cd D:\CacheDeep\RuiC-pixel-explainer\RuiC-pixel-explainer
git fetch origin
git log --oneline origin/main -1
git log --oneline origin/cursor/eco-auto-routing-1e79 -1
git log --oneline origin/cursor/admin-email-login-53d5 -1
git log --oneline origin/cursor/od-channel-connect-f9e6 -1
git log --oneline origin/cursor/od-login-status-96ff -1
```

改路由時，以 `origin/cursor/eco-auto-routing-1e79` 為工作起點，不要假設 `main` 已含今天的修正。

疊加部署的舊事故：整檔覆蓋 `admin.js` 或 sidecar `server.js` 會洗掉線上探測、上游通道、帳號池、用量看板、welcome Deep。每次 scp 前先對 LIVE 做 diff。sidecar 的 `server.js` 改完後跑 `opcpay-sidecar/scripts/assert-admin-detectors-route.sh`，結果必須是 200。

---

## 5. 公開模型

網站、文件、控制台、`/v1/models` 只露出：

| 公開 id | 客戶看到的能力 | 內部上游 |
| --- | --- | --- |
| `deepseek-v4.1-flash` | DeepSeek V4.1 Flash | 依路由走 Eco 或 1214 |
| `kimi-k3.2-flash` | Kimi K3.2 Flash | `kimi-k3.2-flash-eco` |

內部 id，永遠不要當成公開模型：

- `deepseek-v4.1-flash-eco`
- `deepseek-v4.1-flash-1214`
- `deepseek-v4.1-flash-eco-1214`
- `kimi-k3.2-flash-eco`

客戶直接呼叫 `*-eco` 會被代理拒絕。回應會洗掉 Eco 與 1214，也不讓客戶看出上游是 OpenDesign。

售價鎖定（兩段時段都是官方一半）：

- 高峰：每百萬 token，輸入 $0.15、快取命中 $0.003、輸出 $0.60
- 離峰：輸入 $0.075、快取命中 $0.0015、輸出 $0.30
- 計費基數：`model_ratio=0.15`，`completion_ratio=4`，`cache_ratio=0.02`
- 用 `group_ratio` 調售價，不改模型基數
- Kimi 售價跟 DeepSeek 高峰價對齊；離峰靠 `ModelRatio` 補償
- 錢包單位是 Deep。1 Deep = 0.1 USD。顯示匯率固定 `CNY_PER_DEEP = 0.67`
- 詳細價目只放文件頁；首頁只留短句

Kimi 限制見 `repo-docs/kimi-public-model.md`：只有 `/v1/chat/completions`；輸出上限 32,000；`json_schema` 拒絕。

---

## 6. 今天修正後的 Eco 路由

依據：`checks/eco-auto-routing-ship.md`，上線約 17:00–17:04 Asia/Taipei，17:10 複核修正，17:16 再部署。目前頭提交 `45047e4`。備份在 VPS：

- `/opt/cachedeep/backups/routing-eco-auto-20261229T090049Z`
- `/opt/cachedeep/backups/routing-eco-review-20261229T091014Z`
- `/opt/cachedeep/backups/routing-eco-score-20261229T091633Z`

規則：

1. 公開模型仍是 `deepseek-v4.1-flash` 與 `kimi-k3.2-flash`。
2. 複雜度只看**最後一則使用者訊息**。系統提示、歷史、工具說明不計入。
3. 門檻仍是 `T_simple=75`。分數 **小於 75** 走 Eco；**大於或等於 75** 走公開 Flash，渠道再對到 `deepseek-v4.1-flash-1214`。
4. 簡單文字與**圖片**請求都走 `deepseek-v4.1-flash-eco`。
5. 長任務：最後一則使用者訊息估計 token ≥ 2000（`chars/4`，約 8000 字元）走 1214。舊的輸入分數上限是 33，單靠長度推不過 75，所以長任務要另判。歷史仍不計入。
6. Kimi 請求只走 `kimi-k3.2-flash-eco`。
7. Eco 失敗時，用公開 Flash 再試一次，讓渠道送到 1214。重試會還原客戶原本的輸出上限。
8. Eco 上游若 `max_tokens` 為正且小於 1024，只在 Eco 那一次呼叫提高到 1024。閘道原本沒有空回覆修正。Eco 預設推理會吃掉很小的輸出上限，HTTP 200 但內容空白。
9. 通行證方案不再覆寫自動偵測到的模型。結算記錄實際送出的上游模型。
10. `/v1/responses` 用 `input`、`max_output_tokens`，以及 `instructions` 裡的視覺詢問來計分。`/v1/messages` 的 `type: "image"` 算視覺請求。
11. 新渠道只把 `deepseek-v4.1-flash` 對到 `deepseek-v4.1-flash-1214`。Eco 保持不改寫。
12. 客戶回應繼續洗掉 Eco 與 1214。

當日複核後的探測（狀態探測金鑰只在 VPS 使用，本文件不記錄）：

- 簡單文字：HTTP 200，公開模型，上游 Eco
- 圖片：HTTP 200，回覆描述藍底白十字，上游 Eco
- 複雜文字，分數 76：上游 `deepseek-v4.1-flash-1214`
- 長請求，最後一則 2483 token：1214
- Kimi：公開模型，上游 `kimi-k3.2-flash-eco`
- `/v1/models`：只有兩個公開 id
- 帶圖的 Messages 長請求：查到的上游是 Eco
- `/v1/responses` 與 `/v1/messages`：客戶仍收到 503，見第 2 節
- 17:16 Asia/Taipei 再部署後：Responses 會計入 `max_output_tokens`。同一則接近門檻的提示，沒有這個預算時查到 Eco；帶 `max_output_tokens: 2000` 時查到公開 Flash。`instructions` 裡的視覺能力詢問會走 Eco。17:17 的聊天複測仍是簡單文字與圖片走 Eco，`/v1/models` 仍只有兩個公開模型。Responses 呼叫仍回 503。渠道路徑清單沒有打開。

當天稍早的圖片檢查 `checks/flash-eco-image.md` 是在改路由**之前**做的。那時圖片仍被改寫成 1214。該文件用來證明 Eco 本身能讀圖，不能當成改完之後的線上路由。

OpenDesign 的 `/v1/models` 仍把 Eco 標成只接受文字。當日直接探測顯示 Eco 仍能回答圖片問題。列表能力與實際完成結果不一致，這件事還沒關。

---

## 7. OpenDesign 的 Go、Plus 與 5 小時窗

公開額度頁（2026-12-29 約 16:42 Asia/Taipei）：

| 方案 | 7 日 Coding Plan 窗 | 5 小時窗 |
| --- | --- | --- |
| Go | $55 | $18 |
| Go Plus | $74 | 不設此窗口 |
| Go Pro | $107 | 不設此窗口 |
| Go Max | $178 | 不設此窗口 |

只有 Go 同時有 5 小時窗與 7 日窗。Plus、Pro、Max、Ultra 只有 7 日窗。

專案鎖定的 Go Plus 新帳優惠是每月 $14。一般價約 $20。Coding Plan 倍率：Flash 0.5×，Flash Eco 0.27×，Flash 1214 0.42×。Kimi K3.2 Flash Eco 0.42×。公開倍率表上，Go 與 Plus 對已列出的模型倍率相同。

`deepseek-v4.1-flash-eco-1214` 不在公開倍率表。公開錢包目錄的錢包倍率是 1.0。Go 帳單截圖 `checks/od-go-billing-multipliers.png` 顯示其方案倍率 1×。公開頁沒有再次確認這個 1×。在公開頁補上之前，成本計算不要把 eco-1214 當成 0.27× 或 0.42×。

2026-12-29 16:41 Asia/Taipei 的即時讀數（`creditsPerUsd` 當時為 10,000；之後會變，不要把剩餘數字當成現況）：

| 渠道 | 當時方案 | 5 小時窗 |
| --- | --- | --- |
| 1 | Plus | 無。只有 7 日窗 |
| 2 | Plus | 無。只有 7 日窗 |
| 4 | Go | 有 |
| 5 | Go | 有 |
| 6 | Go | 有 |

當時渠道 4、5、6 的 5 小時上限是 50,000 單位，7 日上限是 150,000 單位。渠道 1、2 只有一條 7 日窗。部分控制台標籤仍把 Go 帳號寫成 Go Plus。以 OpenDesign 即時方案為準，不要只看舊標籤。

營運台卡片截圖：`checks/admin-od-quota-cards.png`。渠道 1、2 標 Plus、無 5 小時窗；渠道 4、5、6 標 Go。

OpenDesign 沒有公開配額 API。核准的即時來源是帳號登入後的 `od workspace billing preflight`（營運台實際呼叫 Vela 的 `billing funding-check`）。只顯示 remaining/limit 的百分比，不要自行換算單位。本機百分比也可以從我們自己的消耗日誌估算：面值 × 倍率，對照 Plus 的 $74。

即時讀數預設關閉。開啟方式：在 VPS 的 `admin-console.env` 把 `CD_OD_QUOTA` 設為 1，再重建營運台容器。連接步驟見 `store-docs/od-quota-console.md`。擁有者在上游頁按「連接 OpenDesign」，先輸入自己的兩步驟驗證碼，再開 OpenDesign 登入頁並在時限內核准。本文件不寫驗證碼、裝置碼或密碼。

多帳號故障轉移靠 New API：`RetryTimes≥2`，兩個以上 OD 渠道保持啟用。主帳 402 應改試下一帳。不要把 HTTP 402 傳給客戶，剩餘額度錯誤對外改成 503。儲值後要重新啟用被自動停用的渠道。

---

## 8. 營運台登入路徑

入口：https://admin.cachedeep.com/admin/

2026-12-29 讀取登入頁時，頁面文字是：使用獨立的營運帳號，或以獲授權電郵收取驗證碼。客戶帳號不能登入。

路徑只有這兩條，細節以當下頁面為準：

1. **帳號登入。** 營運使用者名稱、密碼，再加上驗證器的兩步驟碼。擁有者與操作員都要兩步驟。
2. **電郵登入。** 只接受那一個獲授權的擁有者電郵。其他電郵會被拒絕。控制台經既有 Resend 路徑寄出一次性驗證碼。信件不含密碼。驗證通過後設定新密碼。若該帳號還沒有可用的驗證器，同一頁完成綁定。若帳號已有驗證器，仍要目前的驗證器碼，不能靠電郵登入換掉既有驗證器。

登入後，連接 OpenDesign、改渠道網址、刪除客戶、重設兩步驟、處理 API 權杖，還要再確認操作者自己的兩步驟碼。

不要使用客戶控制台帳號登入營運台。`https://cachedeep.com/admin` 在切換完成後應為 404；正式入口是 `admin.cachedeep.com`。

Session cookie 是 Secure，且 `cachedeep.com` 送出帶 `includeSubDomains` 的 HSTS，所以瀏覽器不能用普通 HTTP 隧道開營運台。

本機開發登入與線上分開。線上密碼、TOTP、電郵驗證碼都不在本資料夾。若本機沒有營運台資料庫，用第 12 節的本機指令自己建一個本機擁有者，密碼由你在本機輸入，不要寫進文件或聊天。

---

## 9. 部署布局

VPS 根目錄：`/opt/cachedeep/`

| 路徑 | 內容 |
| --- | --- |
| `/opt/cachedeep/frontend-live` | 正式靜態前端。來源是本倉 `internal/cachedeep-web/` 的 Next 靜態匯出 |
| `/opt/cachedeep/new-api` | New API。資料庫 `/opt/cachedeep/new-api/data/one-api.db`，只綁 `127.0.0.1:3001` |
| `/opt/cachedeep/routing-proxy` | 路由代理，`127.0.0.1:8788`。Caddy 把 `api.cachedeep.com/v1*` 轉到這裡 |
| `/opt/cachedeep/opcpay-sidecar` | 付款、驗證碼、公告、狀態探測，`127.0.0.1:8790` |
| `/opt/cachedeep/admin-console` | 營運台容器 `cachedeep-admin` |
| `/opt/cachedeep/caddy` | Caddy，主機網路，Let’s Encrypt |
| `/opt/cachedeep/secrets` | 機密檔，chmod 600，不進 git |
| `/opt/cachedeep/config` | 站點設定，例如 `site.json`、`pricing.json`、`signup-invites.json` |
| `/opt/cachedeep/data` | 路由混合日誌、營運台資料等 |
| `/opt/cachedeep/scripts` | 渠道腳本。VPS 上的副本才是營運準據 |
| `/opt/cachedeep/backups` | 部署前備份 |
| `/opt/cachedeep/bin/self-heal.sh` | 健康檢查與重啟 |

容器與記憶體上限（`store-docs/vps-live.md`，2026-11-16 數字，之後可能已調）：

- `new-api`
- `cachedeep-opcpay`
- `cachedeep-routing`
- `cachedeep-caddy`
- `cachedeep-admin`

前端鎖定 Next.js 靜態匯出。`internal/frontend-template/` 是舊的 Loopsii/Astro 移植來源，不是線上根目錄。行銷頁以 OpenDesign 匯出為準，不要把 Loopsii 分析或示範資源加回去。

倉庫裡與線上對應的目錄：

| 本機 | 線上 |
| --- | --- |
| `internal/cachedeep-web/` | `/opt/cachedeep/frontend-live` |
| `internal/routing-proxy/` | `/opt/cachedeep/routing-proxy` |
| `opcpay-sidecar/` | `/opt/cachedeep/opcpay-sidecar` |
| `admin-console/` | `/opt/cachedeep/admin-console` |
| `internal/caddy/Caddyfile` 與 `caddy/` | `/opt/cachedeep/caddy/Caddyfile` |
| `internal/ops/od-channels/` | `/opt/cachedeep/scripts/` |

Caddy 要點：`/api/pay*`、`/api/stripe*`、`/api/auth*` 等到 sidecar；`/api/user*`、`/api/token*` 等到 New API；`api.cachedeep.com` 的 `/v1*` 到路由代理。靜態檔由 `/srv` 提供。改 Caddyfile 必須先 `caddy validate`，再原地寫入以保持 bind-mount inode，然後 reload。步驟見 `repo-ops/admin-console-README.md`。

維護前暫停 `cachedeep-self-heal.timer` 與 `cachedeep-od-reaper.timer`，否則自我修復會把停掉的服務拉起來。

---

## 10. 機密放在哪裡（只列檔名）

值只存在 VPS 或 Cursor 保管庫。不要把值複製進 git、本交接資料夾、聊天或日誌。

VPS 目錄：`/opt/cachedeep/secrets/`，檔案權限 600。

| 檔名 | 用途（只列變數名） |
| --- | --- |
| `admin-console.env` | 營運台：`CD_ADMIN_WRITES`、`CD_ADMIN_NEWAPI_TOKEN`、`CD_ADMIN_NEWAPI_USER_ID`、`CD_ADMIN_SECRET_KEY`、`CD_OD_QUOTA` 等。範本：`repo-ops/admin-console.env.example` |
| `resend.env` | `RESEND_API_KEY`。保管庫名稱相同 |
| `opcpay.env` | `opcpay_api_key` |
| `opcpay-session.env` | `CD_PAY_SESSION_SECRET` |
| `opcpay-pass.env` | `opcpay_pass_api_key`。較早檢查曾寫此檔不存在；通行證上線後以主機現況為準 |
| `stripe.env` | `STRIPE_SECRET_KEY`、`STRIPE_PUBLISHABLE_KEY`、`STRIPE_WEBHOOK_SECRET` |
| `site-admin.env` | `CD_SITE_ADMIN_TOKEN` |
| `newapi-admin.env` | `CD_NEWAPI_ADMIN_TOKEN`、`CD_NEWAPI_ADMIN_USER_ID` |
| `turnstile.env` | `TURNSTILE_SITEKEY`、`TURNSTILE_SECRET_KEY` |
| `ext-trial.env` | `CD_EXT_TRIAL_KEY`、`CD_EXT_DEVICE_SALT` |
| `status-probe.env` | `CD_STATUS_PROBE_KEY`，可選 `CD_STATUS_HEARTBEAT_URL` |
| `od-inference.env` 與 `od-inference-2.env` 起的編號檔 | 各渠道推理金鑰。編號與渠道號不是永遠同一個數字，新增前先看 `internal/ops/od-channels/README.md` |

其他只存在主機的機密位置：

- 營運台 OpenDesign 憑證：Docker volume `cachedeep-od-quota`，以 `CD_ADMIN_SECRET_KEY` 衍生的金鑰加密。改這個金鑰後要重新連接帳號
- 營運台兩步驟密文：沒有 `CD_ADMIN_SECRET_KEY` 就讀不出來
- sidecar 管理呼叫用的 token 檔：`/opt/cachedeep/data/route-mix/runtime/sidecar-token`

若金鑰曾出現在聊天裡，先輪替，再繼續開發。

---

## 11. 還沒拍板的事

1. **PR #54、#55、#56、#57 何時合併。** 線上已有部分程式，`main` 還沒有。合併順序要避免後合併的分支蓋掉先上線的檔案。
2. **`/v1/responses` 與 `/v1/messages` 的 503。** 路由已能選模型，渠道 `advanced_routes` 仍只有 `/v1/chat/completions`。要不要把這兩條路徑加進渠道，當天沒改。
3. **Eco 列表仍寫只接受文字。** 實際完成可以讀圖。是否繼續把圖片送到 Eco，要你決定是否接受這個列表不一致。
4. **`deepseek-v4.1-flash-eco-1214` 的方案倍率。** 公開表沒有這個模型。截圖與錢包目錄是 1×。成本預設應繼續用保守的 1×，直到公開頁寫明。
5. **渠道標籤。** 渠道 4、5、6 的即時方案是 Go，舊文件與部分標籤仍寫 Go Plus。`admin-console` README 要求改名並把層級改成 Go。是否已在線上改完，這次沒有登入主機核對。
6. **通行證結算。** 本地測試確認簡單請求會按 Eco 結算。線上狀態探測使用者不在通行證上，所以沒有用真實通行證金鑰再證一次。
7. **狀態探測金鑰。** README 仍要求換成非管理員、有額度上限的探測使用者，並停用舊的無限額權杖。是否已換，這次沒有登入主機核對。
8. **Postgres / Redis。** 早期部署規格要求遷移；線上仍以 SQLite 為帳本。要不要遷，仍是開放決定。
9. **歷史文件與現況不一致。** `backend-runbook.md`、`deploy-handoff.md`、`vps-live.md` 需要一次校正，否則本地接手會讀到過時步驟。
10. **本 checkout 的角色。** 這個資料夾名稱是像素講解片產線，裡面同時有 CacheDeep 的服務程式與文件。本機繼續開發時，先確認你要改的是 CacheDeep 服務，還是像素產線本身。

---

## 12. 在這台電腦上執行與部署

這台機器已確認：

- Node `v24.24.0`
- npm `11.9.0`
- OpenSSH 在 `C:\WINDOWS\System32\OpenSSH\ssh.exe`
- checkout 存在，且含 `admin-console`、`opcpay-sidecar`、`internal/routing-proxy`、`internal/cachedeep-web`、`caddy`、`scripts`

營運台與 sidecar 要求 Node 22.13 或更新。路由代理要求 Node 20 或更新。本機 Node 24 符合。

### 本機測試

在 PowerShell：

```powershell
cd D:\CacheDeep\RuiC-pixel-explainer\RuiC-pixel-explainer

# 路由：今天的修正要在 PR #57 分支上測，main 還沒有這些修正
git fetch origin
git switch cursor/eco-auto-routing-1e79
cd internal\routing-proxy
npm test

cd D:\CacheDeep\RuiC-pixel-explainer\RuiC-pixel-explainer\admin-console
npm test

cd D:\CacheDeep\RuiC-pixel-explainer\RuiC-pixel-explainer\opcpay-sidecar
npm install
npm test
```

`opcpay-sidecar` 的 `npm test` 會呼叫 `bash scripts/assert-admin-detectors-route.sh`。這台是 Windows，若沒有 bash，先分開跑各 `node` 測試，部署後再在 VPS 上跑探測腳本。

本機營運台（只影響本機資料，不是線上）：

```powershell
cd D:\CacheDeep\RuiC-pixel-explainer\RuiC-pixel-explainer\admin-console
$env:CD_ADMIN_DATA_DIR = ".\data"
node --disable-warning=ExperimentalWarning bin/operator.js create <你的本機使用者名稱> owner
$env:CD_ADMIN_COOKIE_SECURE = "0"
npm start
```

`create` 會在本機提示設定密碼。不要把那個密碼寫進文件。

前端靜態檔在 `internal/cachedeep-web/public/`。改完先在本機打開對應 HTML，確認載入、捲動、主題、品牌，再考慮部署。

### 從這台電腦部署

這次交接沒有部署。你要部署時：

1. 先在本機測過。
2. `git fetch`，確認你部署的是含線上修正的分支，而不是落後的 `main`。
3. SSH 到 `root@83.229.125.201`。
4. 先備份要改的服務、設定、前端與 `one-api.db`。備份目錄放 `/opt/cachedeep/backups/`。
5. 只覆蓋這次改過的檔。保留線上的 `docker-compose.yml`；路由代理還要保留線上的 `package.json` 與 `Dockerfile`，除非這次就是要改它們。
6. 在對應目錄 `docker compose up -d --build`。
7. 健康檢查：
   - 路由：在 VPS 上 `curl -sf http://127.0.0.1:8788/health`
   - sidecar：`curl -sf http://127.0.0.1:8790/health`
   - 對外：`https://api.cachedeep.com/v1/models` 仍只應出現兩個公開模型
   - 再各送一筆簡單文字、圖片、複雜文字、Kimi，確認上游分別是 Eco、Eco、1214、Kimi Eco
8. 營運台若同時帶著 #54、#55、#56 的線上檔，只能覆蓋該次改動的檔並重建映像。
9. 改完 sidecar `server.js` 後，跑探測路由腳本，必須 200。

不要從這台電腦把整個 `frontend-live/volt/admin.js` 或整個 sidecar 目錄直接蓋上去。

像素講解片產線是另一條工作：根目錄 `README.md` 與 `SKILL.md`。它與 CacheDeep 閘道分開，不要用產線的匯出步驟去部署 API。

---

## 13. 本資料夾沒有的東西

- `/cursor/stores/self/preferences.md`：這台機器上看不到這個 self store 的 `preferences.md`。已改複製專案庫裡的 `preferences.md`。
- 專案庫的 `docs`、`plans`、`internal/checks` 都看得到，已複製。
- 專案庫 `internal` 的筆記與規格已複製到 `handoff-2026-12-29\internal`。媒體、圖片、壓縮檔、`.env`、建置產物，以及內容帶有權杖片段的筆記沒有複製。
- 沒有複製整個專案庫的程式碼與上傳檔。
- 沒有複製任何 `.env` 實值、資料庫、SSH 私鑰。
- 沒有把線上 VPS 的即時配額、渠道金鑰或登入狀態重新讀一遍。第 7 節的剩餘額度是 2026-12-29 16:41 Asia/Taipei 的讀數。

專案庫若之後還要補文件，來源路徑是：

`C:\Users\User\AppData\Local\Cursor\AgentStores\cursor_agent_stores\bc-c97b58ef-771b-45e1-8893-8404732cb5d5\files`

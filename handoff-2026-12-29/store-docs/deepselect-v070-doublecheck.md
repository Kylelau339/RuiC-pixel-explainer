---
cursor:
  subagentId: "bc-3eace073-a656-5fbd-8527-d446dabf1bfa"
---

# DeepSelect v0.7.0 複核報告

來源：`uploads/DeepSelect-v0.7.0.zip`（解壓於 `/tmp/ds/DeepSelect`，下列 `file:line` 皆為 zip 內 `DeepSelect/` 底下）。對照基準：Library `internal/chrome-selection-ai/`（v0.6.7）。

**結論：** 核心主張 1、2、4、5 大致屬實（卡片、串流、加入對話都真的修好了）。但**假付費牆還剩一條漏網路徑**（Popup／側邊欄的額度狀態卡），且 Kyle 回報的「401 Invalid token + 扣額度」**根因在後端，不在擴充**，我已用探測重現。

## 與 v0.6.7 的實際差異

- `manifest.json`：只多了 `version 0.7.0`、`minimum_chrome_version 116`、content script 多載入 `md.js`。權限不變。
- `bind-content.js`、`security.js`：完全相同。
- 大改：`background.js`（約 1250 行差異）、`content.js`、`popup.js/css/html`、`sidepanel.html`、`i18n.js`、`content.css`。
- 根因級修正：舊 `content.css:3` 的 `all: initial` 會清掉 `:host` 的 CSS 變數（卡片變透明）；新版移除並加註解（`content.css:1-5`）。舊「加入對話」寫入 `chat:<url>` key，但 Popup 讀的是 `cd_chat_sessions_v1`（只在載入時遷移一次），所以看起來沒反應；新版直接寫 sessions store（`background.js:643-709`）。

## 逐項判定

### 1. 假付費牆 — 部分通過（卡片／對話路徑 OK，狀態卡路徑仍有 bug）

**通過（用 vm 抽出 `describeFailure` 實測 + 真 Chrome 載入擴充配本機 mock 後端）：**

| 情境 | 結果 |
|---|---|
| 401 `Invalid token`（串流原樣／包裝成 `upstream_error`／純文字／空 body） | busy，顯示「AI 服務暫時繁忙」+ 重試，**無註冊 CTA** |
| 402 空 body／5xx／502 HTML／200 非 JSON | busy 或 empty，可重試，無註冊 |
| 429 | 「請求太頻繁」可重試 |
| 402/200 帶 `trial_exhausted`／`need_login:true` | 才顯示額度用完 + 註冊 CTA |
| 網路錯誤／AbortError | network／canceled |

判斷邏輯：`background.js:857-880`（明確訊號才算需登入）、`890-899`（含 `invalid token` 正則歸 transient）、`908-995`（分類）。UI 對應 `content.js` `errorText/errorSub` 與 `showResult`（僅 `needLogin` 才出 CTA）。

**問題：**
- **[P1] Popup／側邊欄額度狀態卡仍會假顯示「免費額度已用完」。** `refreshTrialStatus` 只要 body 不是 `ok:false` 就當成功（`background.js:1713-1716`，`claimTrialIfNeeded` 同理 `1698`）。502 HTML、500 JSON、401 JSON 都解析成 `{}`／無 `ok:false`，於是 (a) `cacheTrialLocal` 把好的快取覆寫成 `remaining_deep: undefined`（`1672-1682`），(b) `popup.js:934-948` 用 `normalizeDeep(null)=0`（`99-103`，`Number(null)===0`）→ `remaining<=0.001` → 判定 exhausted。實測（mock 回 502 HTML／500 JSON／401 JSON）狀態卡皆顯示「Free credits used up / Used up」+ 註冊按鈕（截圖：`media/deepselect-v070/popup-status-after-502-shows-used-up.png`）。只有連線中斷才正確顯示離線。
- **[P2] 後端的上游額度錯誤會被當成用戶額度用完。** `hasExplicitNeedLogin` 對 `error.code==="insufficient_quota"` 與訊息含「余额不足／額度已用完」一律視為付費牆（`862-878`）。實測 429 `insufficient_quota`、403「上游账户余额不足」→ exhausted+註冊。這正是 new-api 上游帳戶沒錢時常見的字串，等於假付費牆再發生。建議只信任自家 `/api/ext/*` 的 `need_login/exhausted/trial_exhausted`，不要信 `insufficient_quota` 與自由文字。
- **[P3]** 402 純文字 body（非 JSON）即使寫「試用額度已用完」也歸 busy（`describeFailure` 不看 `bodyText` 做 exhausted 判斷）。
- **[P3] 死碼仍帶舊邏輯：** `runPopupChat`（`1999+`）仍有 `res.status===401`／`402`→需登入（`2036`、`2085`），但 Popup 已改走 `cd-stream` port，`CD_CHAT` 無呼叫端。建議刪除，避免日後誤接回。
- **[P3]** 400 且 body 非 JSON（如 `{oops`）會把原始 body 前 240 字顯示給用戶（`984-993` generic 分支）。
- **[P2] 綁定帳戶模式下 401 一律歸 busy**（除非 body 有 `invalid_bind_token` 等明確碼）。若後端撤銷綁定時只回 `Invalid token`，用戶會永遠看到「繁忙」而不是「請重新登入」。建議 bound 模式遇 401 時再打 `/account`（`1737-1766` 已會回 `need_login`）消歧。

### 2. 卡片跳動／被裁切、加入對話、透明卡 — 通過（附一個邊角）

- 透明：已修（見上，`content.css:1-5`；實測卡片渲染正常，截圖 `media/deepselect-v070/selection-card-clamped-in-viewport.png`）。
- 定位：卡片用文件座標 + 錨點快取（`content.js:1152-1260`），寬度 `min(420, vw-24)`、上下以 `scrollY` 夾住（`1250-1254`），內容長大後 `keepCardInView`（`1269-1277`）重排；結果區 `max-height:300px` 可捲動（`293`）。真 Chrome 600px 高視窗、選取點在視窗上／中／下／畫面外四種情境，卡片 bottom 都 ≤ 588（含長回覆）。
- 加入對話：實測點「Add to chat」→ toast 出現，`chrome.storage.local.cd_chat_sessions_v1` 寫入 user/assistant 兩則；Popup 有 `storage.onChanged` 同步（`popup.js:1632-1645`）。
- **[P3] 怪異模式（無 doctype）頁面：** 用 `document.documentElement.clientHeight` 當視窗高（`content.js:1078, 1212`），quirks mode 下等於整份文件高，夾制失效，卡片可延伸出視窗（實測重現）。改用 `window.innerHeight`／`visualViewport` 即可。
- **[P3]** 結果卡只對 window 捲動負責；頁內自訂捲動容器、小 iframe（`all_frames:true`）內可能仍被裁。
- **[P3]** Popup 若正在 `sending`，會忽略 storage 變更，之後 `persistSessions` 可能覆寫剛加入的訊息（`popup.js:1632`）。
- 小瑕疵：動作標籤 `ACTION_LABELS` 是簡體「总结」（`background.js:59-62`），在英文／繁中 UI 的卡片標頭仍顯示簡體。

### 3. Popup + 側邊欄改版 — 大致屬實

額度條 `meterFill`、剩餘額度、註冊／續購入口（`popup.js:934-1012`）、設定頁、深色模式（`popup.css` `html[data-theme="dark"]`，另有 `prefers-color-scheme` 監聽）、載入動畫（`think-bar`／`stream-caret`）、錯誤訊息＋重試（`popup.js:630-645`）、toast（`.mode-toast`，只用於顯示模式提示）都在，i18n 三語 151 key 齊全無缺漏。Popup 與側邊欄共用 `popup.js/css`。
**差異：** 「方案卡」只有一張「方案與額度」狀態卡（`popup.html:132-141`）+「查看方案」開網頁，**沒有多個價格方案卡**。

### 4. 試用 → 用完 → 註冊／付費漏斗 — 通過（同 1 的 P1 例外）

- 次數用完有兩處入口：結果卡內 CTA（`needLogin` 才出）、Popup upsell 卡（低額度／用完，`popup.js:990-1008`）。聊天送出前若快取顯示已用完會直接擋並引導註冊（`1360-1366`），省一次請求。
- 沒有自動彈窗：所有 `tabs.create` 只在使用者點擊後觸發（`background.js:226, 424, 436`），沒有 `window.open/alert/confirm`、無 `onInstalled` 開頁。
- 例外：P1 的狀態卡假「已用完」會把漏斗誤導給還有額度的人。

### 5. Manifest／機密 — 通過，附建議

- MV3、版本 0.7.0、`minimum_chrome_version 116`（sidePanel.open 所需）、icons 16/48/128 PNG 皆在；`manifest.json` 為合法 JSON；CSP 僅 `'self'` + Google Fonts。
- 權限：`storage, contextMenus, activeTab, scripting, tabs, sidePanel`。**`tabs` 可考慮拿掉**（僅用於 `tabs.query({})` 廣播偏好與取目前分頁，`background.js:590, 1939`；`activeTab` 已涵蓋使用者觸發情境）。
- Host：`api.cachedeep.com`／`www.cachedeep.com` 其實沒被 `fetch` 使用（所有請求都打 `cachedeep.com/api/ext/*`，`OFFICIAL_ENDPOINT` 只是顯示用字串）；可縮到 `cachedeep.com` 一個。`web_accessible_resources: icons/*` 對所有 http(s) 開放但 content script 沒用到（無 `getURL`），讓任何網站能偵測是否安裝，建議移除。
- 機密：全文掃描無硬編碼 API key／token／JWT；唯一 `Bearer` 在 `bind-content.js:117`，帶的是使用者在 cachedeep.com 自己的 session token，只送往 `https://cachedeep.com/api/ext/bind`（且限 official host、HTTPS）。綁定 token 以 `cdx_` 前綴驗證後存 `storage.local`。
- 雜項：`background.js` 檔頭註解仍寫 v0.6.3；zip 內含 `demo-stageshow/`、`.gitignore`，上架包建議排除。

### 6. 「401 Invalid token + 失敗仍扣額度」— 根因在後端

**擴充使用的流程（無任何 API key）：** `POST cachedeep.com/api/ext/trial/claim`（`X-CD-Device-Id` + soft fingerprint）→ `POST cachedeep.com/api/ext/trial/chat`（同 header，`stream:true`；`background.js:1084-1146, 1685-1702`）。綁定後改 `X-CD-Ext-Token: cdx_…` 打 `/api/ext/chat`。擴充**不會也不該**送 `Authorization`，所以「Invalid token」不是擴充端 token 處理錯誤。

**探測（用隨機全新 device id，非任何真實用戶；共 claim 1 次、chat 2 次）：**
1. `GET https://api.cachedeep.com/v1/models`（無 key）→ 401 `{"error":{"message":"Invalid token…","type":"api_error"}}`，這就是 new-api 閘道的標準訊息。
2. `trial/chat` `stream:false` → HTTP 401 `{"ok":false,"error":"upstream_error","message":"Invalid token (request id …)"}`；**額度未扣**（1 → 1）。
3. `trial/chat` `stream:true`（擴充實際用的）→ HTTP 401 原樣轉出上游 `{"error":{"message":"Invalid token…"}}`；**額度 50000 → 49500（1 Deep → 0.99）且 `request_count` 仍為 0**。

→ 結論：`/api/ext/trial/chat` 後端用來呼叫 `api.cachedeep.com/v1` 的**伺服器端金鑰目前被上游判無效**（失效／停用／環境變數錯誤）；而且**串流路徑在預扣之後沒有在上游失敗時退款**（每次約 0.01 Deep，Kyle 的 0.20 ≈ 約 20 次失敗請求或更長輸入的預扣更高，後者為推測）。非串流路徑有退款，只有 stream 路徑沒退。`claim` 回傳的 `claim_token` 擴充從未回傳給 `trial/chat`，但因為非串流路徑已經走到上游才失敗，它不是這次 401 的原因。

擴充端能做的緩解（治標）：(a) 失敗後立即 `refreshTrialStatus`，現在錯誤卡顯示的是**快取**額度（`content.js` `usageMarkup` 用 `msg.trial`）所以會顯示「還剩 1 Deep」與實際不符；(b) 遇到 `Invalid token`／busy 時對 Retry 加退避或限制連點，避免連續扣；(c) 軟重試 `502/503/504`（`background.js:1010-1041`）每次重試都可能再預扣一次。**根治需後端：換有效上游 key + stream 失敗時退款。** 我沒有動 Live 伺服器；探測完之後該 device id 可忽略。

### 7. 靜態檢查／邏輯測試

- `node --check` 全部 8 個 JS 通過；`manifest.json` 合法 JSON；HTML 引用的 script／css／icon 皆存在；無 eslint 設定故未跑 lint。
- 錯誤分類 21 個情境 vm 單元測試（腳本：`internal/deepselect-v070-tests/classify.js`），結果如上。
- Google Chrome 157 真實載入擴充（headed，`DISPLAY=:1`，`--load-extension` 需加 `--disable-features=DisableLoadExtensionCommandLineSwitch,DisableDisableExtensionsExceptCommandLineSwitch` 且 `ignoreDefaultArgs --disable-extensions`），本機 HTTPS mock 取代 `cachedeep.com`：串流成功、401×2、402、429、500 HTML、200 壞 JSON、加入對話、Popup 狀態（腳本：`e2e.js`、`dbg2.js`、`pop.js`）。未錄影，只存兩張截圖。

## 真 bug 優先順序與建議修法

1. **[後端 P0] 上游金鑰無效 + 串流失敗不退款。** 換有效 key；`/api/ext/trial/chat` 與 `/api/ext/chat` 的 stream 路徑在上游非 2xx 或零 token 時退還預扣；並讓 stream 錯誤也包成 `{ok:false,error:"upstream_error"}`。
2. **[擴充 P1] 狀態卡假付費牆。** `refreshTrialStatus`／`claimTrialIfNeeded` 改為 `res.ok && json.ok !== false && json.remaining_deep != null` 才寫快取；否則回 `{ok:false}` 保留舊快取；`popup.js:944` 不要用 `?? 0`，缺值時走 `showOfflineStatus()`。
3. **[擴充 P2] 別把 `insufficient_quota`／「余额不足」自由文字當用戶付費牆**；只認 `need_login`、`exhausted`、`trial_exhausted` 等自家欄位。
4. **[擴充 P2] 失敗後更新額度顯示並對 Retry 退避**，避免用戶看到「1 Deep」卻實際已被扣；bound 模式 401 以 `/account` 消歧（真失效才要求重登）。
5. **[P3]** `clientHeight` → `innerHeight/visualViewport`（quirks mode）；刪除 `runPopupChat` 死碼；移除 `tabs` 權限、多餘 host 與 `web_accessible_resources`；`ACTION_LABELS` 隨 UI 語言；清掉 400 非 JSON 原文外露；上架包排除 `demo-stageshow/`；`inflightController` 從未接到 `fetch`（`1864-1871`，取消沒作用）。

## 產出檔案

- 本報告：`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/deepselect-v070-doublecheck.md`
- 截圖：`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/deepselect-v070/popup-status-after-502-shows-used-up.png`、`.../selection-card-clamped-in-viewport.png`
- 測試腳本：`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/deepselect-v070-tests/{classify,e2e,pop,dbg2}.js`

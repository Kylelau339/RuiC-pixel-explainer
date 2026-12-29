---
cursor:
  subagentId: "bc-b9be53db-095f-5709-a83d-8a0dc5d8d66f"
---

# API-190 — ZCode 401「無效的令牌」診斷

**Verdict: 非 CacheDeep／gateway／OD 故障。** New API 在約 **1.5 ms** 內以使用者 API 金鑰驗證失敗回 `401`；請求未進入 OpenDesign 上游。Cursor TraceID 僅客戶端側，VPS 日誌無此字串屬正常。

## 客戶端錯誤

| 欄位 | 值 |
|------|-----|
| Provider | `new-provider-3`（Cursor／ZCode 側標籤，非 New API channel 名） |
| Model | `deepseek-v4.1-flash` |
| Cursor TraceID | `6a5ef924-ee35-4f09-8268-93ee64238c90`（**0 hits** on VPS） |
| Cursor request | `e3b7e523-09ca-4854-8cd8-8d6f75d03693` |
| New API request id | `202611280121221017618408268d9d6XiiCgrwP` |
| reason / status | `auth_failed` / `401` / `retryable=false` |
| 訊息 | `無效的令牌` |

## 時間線（New API 時鐘 = UTC+8，等同 Hong Kong）

| 時間 (UTC+8) | 事件 |
|--------------|------|
| 09:20:13 | IP `219.77.182.176` 控制台登入成功（`auth/refresh`、`/api/user/self`、列 token） |
| 09:20:26 | 同 IP `POST /api/token/137/key` — 揭開 **token 137**（`api181-smoke-141842`） |
| **09:21:22** | **命中 request id**：`POST /v1/chat/completions` → **401** · `user 3` · `無效的令牌` · **1.55 ms** |
| 09:22:40–09:22:59 | 同 IP **大量 DELETE** token（含 #5/#9/#6/#26–29/#48 `ext-trial-pool-v2` 等） |
| 09:23:30 | 再一次 `POST /v1/chat/completions` → 401 · `user 3` · `無效的令牌`（`…Y0DzoNOA`） |

## 日誌命中

| 來源 | Request id | TraceID |
|------|------------|---------|
| `new-api` | **2**（`XiiCgrwP` + 後續 `Y0DzoNOA`） | **0** |
| `cachedeep-routing` | **0**（該時段無 chat 錯誤列；proxy 健康） | **0** |
| `cachedeep-caddy` | **0**（stdout 無此 id；非阻擋） | **0** |

關鍵列：

```text
[GIN] 2026/11/28 - 09:21:22 | relay | 202611280121221017618408268d9d6XiiCgrwP | 401 | 1.546536ms | 219.77.182.176 | POST /v1/chat/completions
[ERR] 2026/11/28 - 09:21:22 | 202611280121221017618408268d9d6XiiCgrwP | user 3 | 無效的令牌
```

## 帳號／金鑰狀態（SQLite，無洩漏 key）

- User **id=3** `kylelau339`（Root），status 正常。
- Token **137**（失敗前剛揭 key）：`status=2`（**停用**）、`remain_quota=0`、`unlimited_quota=0`、未 soft-delete — 典型 smoke 金鑰，不可用於正式呼叫。
- 先前可用金鑰 **#48 `ext-trial-pool-v2`**（近期成功 chat）於 **09:22:47** soft-delete。
- 診斷當下：user 3 **已無任何** `status=1` 且未刪除之 token。

假金鑰探測（對照）：`https://api.cachedeep.com/v1/chat/completions` → **401** `Invalid token`（英文 locale；語意同「無效的令牌」）。

## 路徑健康（排除 outage／OD）

| Probe | Result |
|-------|--------|
| Containers | `new-api` / `cachedeep-routing` / `cachedeep-caddy` / `opcpay` **healthy** |
| Routing `/health` | `ok:true`，upstream `http://new-api:3000` |
| `GET /api/status`（本機＋公開） | **200** |
| `GET /v1/models`（無 auth） | **401**（邊緣＋New API 存活之預期） |
| 失敗延遲 **~1.5 ms** | 僅本地 token 校驗；**不可能**已打到 OD |

## 分類

| 假設 | 結論 |
|------|------|
| CacheDeep／routing-proxy／Caddy bug | **否** |
| OD upstream outage | **否**（未到達） |
| 壞／停用／已撤銷／錯置之使用者 API token | **是** |

## 給 Kyle 的建議（可選修復；未代操作）

1. 於 https://cachedeep.com/console.html 新建一枚 **啟用中**、額度足夠（或 unlimited）的 API 金鑰。  
2. 將 ZCode／Cursor provider `new-provider-3` 的 Bearer 換成新 key（勿用 `api181-smoke-*` 等已停用 smoke 金鑰）。  
3. Base URL 維持 `https://api.cachedeep.com/v1`；模型 `deepseek-v4.1-flash`。

**本診斷未改生產設定、未重建 token、未 redeploy。**

## Evidence

- 本檔：`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api190-zcode-401-diagnosis.md`
- VPS：`root@83.229.125.201` · DB `/opt/cachedeep/new-api/data/one-api.db`
- 先例格式：`internal/api105-flash-eof-diagnosis.md`

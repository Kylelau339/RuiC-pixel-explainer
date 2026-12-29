# 內地用戶會否特別多 502？

Updated: 2026-11-28 (Asia/Hong_Kong) · **API-193**（與 API-192 併發／上游 524 **分開**）

## 一句話

**不會。** 內地（`CF-IPCountry=CN`）經 Cloudflare 到 VPS 的 apex／www，近七日 502 率約 **0.08%**，略高於美／港但仍屬偶發；**CF 邊無 503／524**。`api.cachedeep.com` 為 DNS grey（無 CF 國家頭），閘道 502／504 多為長流 `EOF`／逾時與容器重啟瞬間，且高度集中於少數客戶端 IP——**不是「內地路徑被擋」**。客戶看到的 **524** 屬上游 OD（見 [`concurrency-524.md`](./concurrency-524.md)），與此題無關。

Pref：內地走 Cloudflare → VPS；**不做端口加速**。

## 路徑

| 主機 | DNS | 國家標記 |
|------|-----|----------|
| `cachedeep.com` / `www` | CF **orange** | 有 `CF-IPCountry`；可用 CF Analytics |
| `api.cachedeep.com` | CF **grey** | **無** CF 國家頭；Caddy 見真實客戶 IP（再 GeoIP） |

## Apex／www（CF Analytics · 約 2026-11-21 → 11-28 UTC）

| 國家 | 請求量 | edge **502** | **503** | **524** | 502 率 |
|------|-------:|-------------:|--------:|--------:|-------:|
| **CN** | 97 875 | **80** | **0** | **0** | **0.082%** |
| US | 18 044 | 9 | 0 | 0 | 0.050% |
| HK | 21 789 | 5 | 0 | 0 | 0.023% |
| SG | 6 227 | 0 | 0 | 0 | 0% |

- 內地請求量遠高於其他國家；絕對 502 筆數多，但**比率仍低於千分之一**。
- Zone 內 **total 503 = 0、total 524 = 0**（CacheDeep 自己的 Cloudflare **沒有**對內地發 524）。

### Caddy 閘道對照（retained ≈ Caddy 啟動 2026-11-23 起 · `http.log.error`）

Apex／www 帶 `Cf-Ipcountry` 的 **502**：

| 桶 | 筆數 | 主因 |
|----|-----:|------|
| **CN** | 20 | 多為單一 IPv6 客戶 `EOF`／對 `:3001` `connection reset`；另有 11-27 晚間重啟窗口 |
| **非 CN**（US） | 4 | 全部在 **11-27 22:22 HKT** `new-api` 重啟 → `dial :3001 connection refused`（與內地同一波運維） |

→ 與 CF Analytics「偶發、非內地專屬」一致；Caddy 視窗較短故筆數少於 CF。

## API（DNS grey · Caddy 7d retained + GeoIP）

| | 502 | 504 | 503／524（Caddy） |
|--|----:|----:|-------------------:|
| 合計 | 243 | 44 | **0** |
| Geo **CN** | 233 | 29 | — |
| 非 CN | 10 | 15 | — |

- **無 `CF-IPCountry`**（grey 設計如此）；國家靠客戶 IP GeoIP。
- CN 佔閘道 5xx 約 **91%**——與實際流量以內地為主相符；**前兩名 CN IP 合佔 CN 錯誤約 84%**（集中，非全國性）。
- 主因分類：`EOF`／客戶中斷、`timeout`／headers 逾時、少數 routing／new-api **connection refused**（重啟）。路徑幾乎全是 `/v1/chat/completions` 長流。
- New API 日誌中的 **524／大量 503** 來自 **上游 OD Cloudflare**（或通道忙），客戶 IP 常被記成 routing Docker（`172.18.0.4`）——**不能**解讀成「內地 CF→VPS 502」。處理見 API-192／[`concurrency-524.md`](./concurrency-524.md)。

## 分類

| 假設 | 結論 |
|------|------|
| 內地經 CF 特別容易 502 | **否**（率 ~0.08%，無系統性尖峰） |
| 內地專屬 503／524（CacheDeep CF） | **否**（apex CF 為 0） |
| 需要端口加速才能穩 | **否**（與 pref 一致：維持 CF→VPS、不做端口加速） |
| 與併發上游 524 同一問題 | **否**（分開；API-192） |

## 建議

- 報障時要 **狀態碼 + 主機（apex 或 api）+ 時間 + request id**；很多「一直 502」實為 **503／上游 524／401**。
- 長流 EOF／空閒硬化見 [`long-stream-disconnects.md`](./long-stream-disconnects.md)（API-194；疊在 API-180／181／192）。
- 可選：Caddy 開 access log（含 `Cf-Ipcountry`）以便日後直接算率。

## Related

- 近窗閘道 502 總覽：`internal/api191-502-check.md`
- 上游併發 524：[`concurrency-524.md`](./concurrency-524.md)
- 軟重試／長流：[`network-reliability.md`](./network-reliability.md)
- 長流中斷：[`long-stream-disconnects.md`](./long-stream-disconnects.md)
- Ship：`internal/api193-mainland-502-ship.md` · `internal/api194-long-stream-ship.md`

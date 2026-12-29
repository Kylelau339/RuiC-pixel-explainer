# 長流中斷／EOF／空閒（API-194）

Updated: 2026-11-28 (Asia/Hong_Kong) · **API-194 LIVE**（疊在 API-180／181／192 之上）

## 一句話

API grey 閘道上的 502／504，**多數是客戶端長流中途離開或逾時**，且高度集中少數 IP（見 [`mainland-502.md`](./mainland-502.md)／API-193）——**不是**「內地路徑壞了」，也**不是**上游併發 524（見 [`concurrency-524.md`](./concurrency-524.md)／API-192）。本站能做的是：**別因我們的空閒／逾時把流切斷**；客戶已斷則安靜釋放；仍在線時給清楚可重試錯誤。

## 我們已優化什麼

| 層 | 行為 |
|----|------|
| SSE 保活 | 上游靜默時每 **10s** 發 `: cd-ka` 註解（API-194；原 15s），降低 NAT／行動網空閒斷線 |
| 軟重連／軟恢復 | API-181：首包前 bootstrap 重試；尚無 assistant delta 時可靜默再取上游；中途改軟 SSE，不 `res.destroy` |
| 客戶已離 | API-194：偵測 `close` → **取消上游 reader**、不再寫 soft JSON 進死連線；inflight 槽照常釋放 |
| 更清楚錯誤 | 軟 SSE／JSON：`code=stream_interrupted`；`detail` 穩定碼：`upstream_eof`／`upstream_idle_timeout`／`empty_stream`／…；標頭 `x-cd-stream-cut: 1` |
| Caddy `/v1*` | 讀寫仍 **24h**；`response_header_timeout` **5m**（首包前 bootstrap 等上游）；keepalive **120s**（對齊 proxy） |
| 上游忙碌 | API-192：CF 520–524 → CacheDeep **可重試 503**；軟併發門檻（預設 16） |

## 我們**不**宣稱什麼

- **無法**在客戶 Wi‑Fi 掉線、瀏覽器／Agent **主動 abort**、或本機送出數 MB 後取消時，替客戶「接回」已斷的 TCP。
- **無法**把已寫出的 assistant tokens 在硬中斷後無客戶端支援下無縫續傳——我們的職責是**不要自己製造**那種中斷。
- 少數重度客戶 IP 佔閘道錯誤大部分時，屬客戶／路徑行為，**不是**全網故障；報障請帶狀態碼、時間、request id。

## 客戶端建議

1. 尊重 `retryable` + `Retry-After`；看見 `stream_interrupted` → 重試**本輪**即可。
2. Agent／IDE：避免一次開滿 ~20 長流（見 API-192）；控制本機併發。
3. 超大請求體若本機中途取消，Caddy 會記 `EOF`／`context canceled`——屬客戶中斷，非本站 idle 殺線。

## Knobs

| Env / Caddy | Default | 含義 |
|-------------|---------|------|
| `CD_SSE_KEEPALIVE_MS` | `10000` | SSE 空閒保活（0=關） |
| `CD_STREAM_BOOTSTRAP_RETRIES` | `2` | 首包前軟重試 |
| `CD_CLIENT_KEEPALIVE_MS` | `120000` | 客戶↔proxy HTTP keepalive |
| Caddy `response_header_timeout` | `5m` | 等 routing-proxy 首包 |
| Caddy `read/write_timeout` | `24h` | 長流預算（勿當「再拉高就解 EOF」） |

Health：`sse_keepalive_ms`、`stream_cut_code=stream_interrupted`、`client_abort_cancels_upstream`、`soft_map_cf_edge`、`inflight`。

## Related

- 內地 502 調查：[`mainland-502.md`](./mainland-502.md)（API-193）
- 併發 524：[`concurrency-524.md`](./concurrency-524.md)（API-192）
- 軟恢復總覽：[`network-reliability.md`](./network-reliability.md)（API-181）
- 長會話生存：[`network-deep-optimize.md`](./network-deep-optimize.md)（API-180）
- Ship：`internal/api194-long-stream-ship.md`

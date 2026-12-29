# Concurrency ≈20 → CF 524（API-192）

Updated: 2026-11-28 (Asia/Hong_Kong) · **API-192 LIVE**

## 一句話

客戶看到的 **524** 不是 CacheDeep 的 Cloudflare，也不是 Caddy 讀寫逾時；是 **上游 OD 門口**（`open-design.ai`）在高併發下回 **Cloudflare 524**（約 100s 無首包），New API 再把 `524` 原樣轉出。約 **20** 路同時 chat completion 會把共享 OD 帳打滿。

## Free-auth 能否推理？

**可以。** Welcome Deep／擴充 trial 等仍走公開 `deepseek-v4.1-flash` → routing-proxy → New API → OD channels。  
容量是 **共享上游**，不是「免費用戶另有無限通道」。滿載時應看到 CacheDeep **軟錯誤**（可重試），而不是假成功或誇大併發上限。

## 路徑與誰超時

```
Client → api.cachedeep.com（DNS grey，無 CF 代理）
      → Caddy /v1*（read/write 已 24h · API-180）
      → routing-proxy :8788
      → New API
      → OD channels（amr-link… 前有 Cloudflare）
```

| 層 | 與 524 關係 |
|----|-------------|
| CacheDeep CF（`api` grey） | **無關** — 不會對 `api` 發 CF 524 |
| Caddy `read_timeout`／`write_timeout` | **已是 24h** — 再拉高無解 524 |
| Caddy `response_header_timeout` 3m | 足夠（OD 524 約 **2m5s** 即回 headers） |
| routing-proxy `CD_UPSTREAM_MAX_SOCKETS=64` | 非瓶頸 |
| New API → OD | **瓶頸** — 上游 CF 524；日誌可見 HTML `524: A timeout occurred` |
| API-174 重試 | 原只重試 **502/503/504**；**不含 524**（且每跳 ~100s，重試會拖更久） |

## 日誌對照（2026-11-28 HKT）

- New API：`channel error … status code: 524`；GIN `| 524 | 2m5.0…s | … POST /v1/chat/completions`
- 同時段雙 channel（#1／#2）皆可 524 → 單靠 New API failover 不夠
- 尖峰分鐘可見數十筆 524（例 02:38、04:29 附近），與「約 20 併發」敘述一致
- 擴充 trial token（`ext-trial-pool-v2`）亦出現在 524 日誌中 — free path 同樣吃共享 OD

## 硬化（已上線，overlay-only）

1. **軟映射** — 上游 **520–524** → 客戶端 **503** CacheDeep JSON（`service_unavailable` + `retryable:true` + `Retry-After:5`）；**永不**把 CF HTML／524 狀態碼傳給客戶。Detail 收成 `upstream_timeout`（無 OD 名）。
2. **軟併發門檻** — `CD_MAX_INFLIGHT=16`（可調）；超出先排隊最多 `CD_INFLIGHT_WAIT_MS=12000`／佇列 `CD_INFLIGHT_QUEUE_MAX=40`；再滿 → 503 + `x-cd-inflight: shed`（誠實限流，不謊稱無限容量）。
3. **不重試 524** — 避免 2m × N 疊加；502/503/504 短重試（API-174）保留。
4. **Caddy** — **不改** 逾時（錯誤槓桿）。

### Knobs（`cachedeep-routing`）

| Env | Default | 含義 |
|-----|---------|------|
| `CD_MAX_INFLIGHT` | `16` | 同時重型 `/v1` 流（0=關） |
| `CD_INFLIGHT_WAIT_MS` | `12000` | 排隊等待 |
| `CD_INFLIGHT_QUEUE_MAX` | `40` | 等待佇列深度 |

Health：`inflight`、`soft_map_cf_edge=520-524`。

## 客戶端建議

- 尊重 `retryable` + `Retry-After`（滿載約 5s）
- Agent／多開：控制本機併發，勿一次打滿 ~20 長流
- 不要把 524 當成「CacheDeep Cloudflare 掛了」— `api` 為 grey

## Related

- Soft reliability：[`network-reliability.md`](./network-reliability.md)（API-181）
- Soft 503：[`gateway-resilience.md`](./gateway-resilience.md)（API-174）
- 長流：[`network-deep-optimize.md`](./network-deep-optimize.md)（API-180）
- 長流中斷／EOF：[`long-stream-disconnects.md`](./long-stream-disconnects.md)（API-194）
- 多 OD：[`od-multi-account-routing.md`](./od-multi-account-routing.md)
- Ship：`internal/api192-concurrency-524-ship.md` · `internal/api194-long-stream-ship.md`

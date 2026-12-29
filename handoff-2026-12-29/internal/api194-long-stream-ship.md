---
cursor:
  subagentId: "bc-47e3d629-55c9-5206-a8ce-20d2f99abaa7"
---

# Ship: API-194 — Long-stream disconnect soft reliability + `#network` copy

Updated: 2026-11-28 ~10:40 Asia/Hong_Kong (UTC+8) · **LIVE**

## Goal

From API-193: api grey 502／504 多為長流 EOF／逾時且集中少數 IP。疊在 API-180／181／192 上，軟化 **mid-stream client disconnect／EOF／idle**；首頁 `#network` 書面語改為「**已**針對網絡再優化」，反映 API-192／194。Overlay-only。

## Fix (overlay-only)

### routing-proxy

| Piece | Change |
|-------|--------|
| SSE KA | Default **`CD_SSE_KEEPALIVE_MS=10000`**（was 15s） |
| Client gone | `req/res close` → cancel upstream reader；不再對死連線寫 soft JSON |
| Soft resume | Keep API-181 bootstrap + mid-stream silent re-fetch（並略過 CF 52x 路徑） |
| Clearer errors | Soft cut：`code=stream_interrupted`；`detail`=`upstream_eof`／`upstream_idle_timeout`／`empty_stream`／…；`x-cd-stream-cut: 1` |
| Health | `stream_cut_code`、`client_abort_cancels_upstream`、`sse_keepalive_ms=10000` |

### Caddy `/v1*`

| Knob | Before | After |
|------|--------|-------|
| `response_header_timeout` | 3m | **5m**（bootstrap 等首包） |
| `keepalive` | 90s | **120s**（對齊 proxy） |
| `read/write_timeout` | 24h | **unchanged** |

### Homepage `#network`

| Locale | Lead gist | Note |
|--------|-----------|------|
| zh-Hant | 我們**已**針對網絡再優化：軟重連、SSE 保活與軟恢復… | 已優化：… SSE 保活 **10s** · 軟重連／軟恢復 · 上游逾時→可重試 **503** … |
| zh-Hans | 我们**已**针对网络再优化… | 已优化：… SSE 保活 10s … |
| en | We **improved** the network path… | Improved: … SSE keepalive 10s … busy upstream → retryable 503 … |

Stamp／bust：`api194-network`。Pricing strip 同步一句。

## Deploy

| Item | Value |
|------|-------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api194-20261128T021236Z/` · `caddy-api194-…` · `api194-fe-…` |
| Live `server.js` md5 | `c8b43f5ed9403b8a71f5e99d6016deb8`（disk = container） |
| Marker | `/opt/cachedeep/config/API194-LONG-STREAM.txt` · FE `API194-NETWORK.txt` |
| Compose | `CD_SSE_KEEPALIVE_MS=10000`（+ prior 174／180／181／192） |
| Lock | acquired then released |

## Smoke

| Probe | Result |
|-------|--------|
| Health | `sse_keepalive_ms=10000`, `stream_cut_code=stream_interrupted`, `client_abort_cancels_upstream=true`, API-192 inflight／soft_map intact |
| `/internal/stream-survival?seconds=12` | **done**, pings ok |
| Caddy validate／reload | OK；`response_header_timeout 5m`、`keepalive 120s` |
| Live `https://cachedeep.com/` | `data-stamp=api194-network`；lead／note 新文案 |
| Screenshot | section + mobile（dismiss 命中海報後） |

Proof: `media/network/api194-health.json` · `media/frontend/api194-network-section-zh.png` · `api194-network-mobile-zh.png` · `api194-network-desktop-zh.png`

## Docs

- `docs/long-stream-disconnects.md` — 客戶／ops 限制與 knobs
- Pointers from reliability／mainland-502／concurrency-524／network-deep-optimize
- Store mirror: `internal/routing-proxy/{server.js,docker-compose.yml,README.md}` · `internal/caddy/Caddyfile` · `internal/cachedeep-web/out/{index.html,pricing/index.html,volt/od-landing-*}`

## Kyle 書面語（短）

API 閘道多數 502／504 來自長對話中途離開或逾時，且集中少數客戶端，並非內地整網不通。我們已再優化長流：SSE 保活縮至十秒、客戶斷線即釋放上游、中斷錯誤改為清楚可重試；Caddy 首包等待略放寬。首頁「連線優勢」亦已改為「已針對網絡再優化」文案並上線。客戶本機主動取消或斷網，仍無法由伺服器單方面接回。

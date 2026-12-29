---
cursor:
  subagentId: "bc-45722b5c-6f74-5d2a-9346-d758ecd292c9"
---

# Ship: API-212 — early SSE headers (WorkBuddy ~30s interrupt)

Updated: 2026-11-28 21:06 Asia/Taipei (UTC+8) · **LIVE**

## Root cause

WorkBuddy UI: 「已处理 ~37s」→「等待模型响应」→「任务被中断」; queue copy「答案在排队叫号…」. Customer defaults (in/out tokens) unchanged; hits ~30s then interrupt every time.

Routing-proxy (API-181) **withheld HTTP response headers until the first upstream body byte**. On large WorkBuddy POSTs (~0.8–1MB) + OD prefill + API-210 failover delay, client TTFB / response-start stayed dark for ~30s → idle-before-SSE timeout (not a mid-stream cut after tokens). Caddy/proxy mid-stream KA alone cannot help if headers never open.

Screenshots: `media/support/workbuddy-30s-interrupt-chat.png`, `media/support/workbuddy-37s-interrupted.png`.

## Fix

On upstream **2xx** stream: `writeHead` immediately, emit `: cd-open\n\n`, arm SSE KA (10s) **before** waiting on first body byte. Soft-map ≥400 still happens before headers. Bootstrap/mid-stream errors after open → soft SSE (not second `writeHead`). Ops-only `CD_DEBUG_DELAY_FIRST_CHUNK_MS` (default 0) for delayed-first-token repro.

## Deploy stamp

| Item | Value |
|------|-------|
| Proxy backup | `/opt/cachedeep/backups/routing-proxy-api212-20261128T125655Z/` |
| Live `server.js` md5 | `8facd2edef23d3e1f8f6253d710e5cd2` |
| Debug delay | **unset / 0** in production (used 35000 only for TTFB proof) |
| Health | `debug_delay_first_chunk_ms: 0`, `sse_keepalive_ms: 10000` |

## Proof

Store: `internal/api212-proof/`

| Probe | Result |
|-------|--------|
| Delayed first-token (35s debug delay), raw TCP → `:8788` | Headers + `: cd-open` at **1.28s**; `: cd-ka` at 11/21/31s; data at **36.3s** |
| `GET /internal/stream-survival?seconds=100` | **100.0s** done |
| Public HTTPS long chat | **108.5s**, completed, `: cd-open` at **1.59s**, `survived_ge_90s: true` |

## Customer note (short)

Streams no longer wait for the model’s first token before the HTTP/SSE session starts. Keepalives run during long “thinking” / prefill so clients like WorkBuddy should not die at ~30s on 「等待模型响应」.

## Follow-up (Bugbot)

Guarded post-open bootstrap throws + server catch: if SSE headers already sent, emit soft SSE + `res.end` instead of a second `writeHead` (avoids hanging open streams).

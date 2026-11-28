---
cursor:
  subagentId: "bc-6235383e-d85f-501c-8a97-36b6124cd536"
---

# Ship: API-210 — OD empty-wallet 402 failover + client scrub

Updated: 2026-11-28 20:27 Asia/Taipei (UTC+8) · **LIVE**

## Root cause (one paragraph)

Live New API `request_policy.RetryTimes` was **`0`** while channel 1 stayed primary (`priority=10`) and OD account1 returned **`402 insufficient_balance`**. `AutomaticRetryStatusCodes` already included **`401-407`** (so 402 was eligible), but with zero retries New API never attempted channel 2 and relayed 402 to customers. Auto-disable was also off (`AutomaticDisableChannelEnabled=false`, disable codes only `401`), so the empty primary stayed selectable. Routing-proxy only soft-retried **502/503/504**, so it neither failed over nor scrubbed 402. Historical “auto-switch when one OD has no money” depended on New API retry/auto-ban — that budget had regressed to zero.

## Fix stamp

| Layer | Change |
|-------|--------|
| New API request_policy | `RetryTimes=2`; keep retry codes incl. `401-407`; `AutomaticDisableChannelEnabled=true`; `AutomaticDisableStatusCodes=401,402`; keywords add `insufficient_balance` / Coding Plan exhausted; `AutomaticEnableChannelEnabled=false` (re-enable after Kyle tops up) |
| Channel primary | Unchanged: ch1 **priority 10**, ch2 **priority 1** (API-180 failover-primary). Sticky affinity rules remain Codex/Claude-only — DeepSeek flash uses priority + retry. |
| routing-proxy | Soft-map upstream **402** / wallet-quota bodies → CacheDeep **503** `service_unavailable` (`detail=upstream_quota_exhausted` or `No available upstream`); never pass client HTTP 402 |
| Docs | `docs/od-multi-account-routing.md`, `docs/gateway-resilience.md`, `internal/routing-proxy/README.md` |

## Deploy

| Item | Value |
|------|-------|
| Policy backup | `/opt/cachedeep/backups/api210-od-failover-20261128T122138Z/` |
| Proxy backup | `/opt/cachedeep/backups/routing-proxy-api210-*` |
| Live `server.js` md5 | `1bc2dae115f235c1346fe7fd2a638ecf` (disk = container) |
| Marker | `/opt/cachedeep/config/API210-OD-FAILOVER-402.txt` |
| Post-fix channels | ch1 **status=3** (auto-disabled empty); ch2 **status=1** |

## Proof

Store copies: `internal/api210-proof/` · VPS full: `/opt/cachedeep/backups/api210-smoke-20261128T122348Z/`

| Probe | HTTP | Notes |
|-------|------|-------|
| A public (ch1 already auto-disabled) | **200** | Serves via ch2 |
| B smoke `api210-smoke2` with ch1 re-enabled briefly | **200** | `use_channel:["1","2"]`; attempt1 ch1 402 → `retry_status_matched` → attempt2 ch2 success; ch1 auto-disable |
| Live user traffic (same window) | **200** | `use_channel:["1","1","2"]` then success on ch2 |
| C both unavailable | **503** | CacheDeep `service_unavailable` + `retryable:true`; **no** client 402 / `insufficient_balance` |
| D restore | **200** | ch2 up |

Disposable tokens `api210-*` disabled + quota 0; keys not stored in ship docs.

## Ops note for Kyle

After topping up OD **帳號一**, re-enable channel 1 in New API (status=1 + abilities). Auto-enable left **off** so an empty wallet is not flapped back online by health checks.

## Bugbot follow-up (same day)

Fixed streaming soft-map gate (402/500 channel-fail → 503 before `writeHead`), `clientLocale` in `proxy()`, and quota-phrase false positive on HTTP 200. Stream smoke: HTTP **503** `service_unavailable`, no 402 / `insufficient_balance` / 分組 leak. Live md5 `b6debdf501a1cb9f167fe0651bd3e818`.

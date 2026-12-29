---
cursor:
  subagentId: "bc-f3122365-f34a-5969-aba0-cddb10a7a161"
---

# API-228 ship — customer Deep/quota → 403, never gateway 502

**When:** 2026-11-29 ~22:28 Asia/Taipei  
**Scope:** routing-proxy balance mapping only. Eco visibility = API-229 (untouched). Protect list untouched.

## Problem

Customer New API shortfall (`Not enough quota to pre-consume…` / `insufficient_user_quota`) must not surface as a gateway **502**. Upstream OD wallet exhaustion remains the separate API-210 soft-**503** path.

## Live evidence (before)

- New API GIN: many `403` + `Not enough quota to pre-consume…` from customer IP.
- Zero-quota probe body: `code=insufficient_user_quota`, HTTP 403 (raw New API text).
- Soft catch path previously could emit **502** via `softUnavailableError({ status: 502 })`.

## Fix

`internal/routing-proxy/server.js`:

1. Detect customer shortfall: pre-consume / `Insufficient user quota` / `insufficient_user_quota`.
2. Map → CacheDeep **403** + `code/type=insufficient_quota` + bilingual Deep 不足／請儲值 (docs-aligned). Headers: `x-cd-quota: insufficient`, `x-cd-retryable: 0`.
3. Exclude customer bodies from upstream OD soft-map (`bodyLooksUpstreamQuotaExhausted` / `shouldSoftMapError`).
4. Soft path never emits gateway **502** (`softHttpStatus` maps 502→503; top-level catch uses 503).

## Live deploy

- SCP + `docker compose build/up` on VPS `cachedeep-routing`.
- Smoke user `a228s62269` (uid 174) zero quota → then **disabled** (`status=2`).

### Smoke (Asia/Taipei)

| Path | Result |
|------|--------|
| New API `:3001` | 403 raw `insufficient_user_quota` |
| Proxy `:8788` EN | 403 `insufficient_quota` + `x-cd-quota: insufficient` |
| Proxy ZH-Hant | 403 message `Deep 不足，請儲值後再試。` |
| `https://api.cachedeep.com` | HTTP/2 **403**, same branded body — **not 502** |
| `node server.js --smoke` | `api228_ok: true` (customer vs upstream 402 separated) |

## Not in this ship

- Eco model visibility / scrub (API-229).
- Protect-list changes.
- Prod New API / OD config beyond routing-proxy rebuild.

## PR branch

`cursor/fix-balance-quota-errors-a161` · https://github.com/Kylelau339/RuiC-pixel-explainer/pull/22

## Retry after provider capacity error (2026-11-29 ~22:29 Asia/Taipei)

Re-verified live after the transient capacity blip. No code change; no PR rewrite.

- `cachedeep-routing` healthy; image still includes API-228 (`customerQuotaInsufficientError`); `node server.js --smoke` → `api228_ok: true`
- Public `https://api.cachedeep.com/v1/chat/completions` zero-quota smoke → **HTTP/2 403**, `x-cd-quota: insufficient`, body `insufficient_quota` / `Deep 不足，請儲值後再試。` — **not 502**
- Loopback `:8788` EN → same 403 branded body
- Protect users still active (kylelau339/340/345/346, xmidusa). Smoke uid 174 disabled after retry.

## Bugbot follow-up (SSE bootstrap)

If SSE headers were already open, bootstrap retry used `endOpenedSoft` → retryable `stream_interrupted`. Now writes `customerQuotaInsufficientSsePayload` (`code=insufficient_quota`, `retryable: false` + `[DONE]`). Live rebuilt; public HTTPS still **403** branded, not 502.

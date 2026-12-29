---
cursor:
  subagentId: "bc-e407616e-698a-5790-b982-3ae13941353a"
---

# Ship: API-171 — `max_tokens` edge policy

Updated: 2026-11-27 21:37 Asia/Taipei (UTC+8) · **LIVE**

## Decision (final — Kyle)

| Item | Value |
|------|-------|
| Artificial clamp | **OFF** (`CD_MAX_TOKENS_CAP=off`) |
| Product intent | Model may use its full output budget — no 16k/128k edge cap |
| Sanitize | Drop non-numeric `max_tokens` / `max_completion_tokens` garbage |
| Insane reject | **400** only if value **> 1e9** (`max_tokens_insane`) |
| Optional ops | Set `CD_MAX_TOKENS_CAP` to a positive int to re-enable clamp |

## History

1. First ship: clamp **16384** (audit 8k–16k band).
2. Kyle: 16k too low → raise / then **disable** —「正常佢 model 可以用幾多咪幾多」.

## Code (on merged 168/170 `server.js`)

| File | Change |
|------|--------|
| `internal/routing-proxy/server.js` | `sanitizeChatMaxTokens()`; default cap `null`; insane `1e9`; 168 eco scrub + 170 force-pool strip preserved |
| `internal/routing-proxy/docker-compose.yml` | `CD_MAX_TOKENS_CAP=off` |
| `internal/routing-proxy/README.md` | Document off-by-default |

Headers: `x-cd-max-tokens-cap: off` · `x-cd-max-tokens-sanitized: 1` · `x-cd-max-tokens-clamped: 1` (only if ops cap set).

`/health`: `max_tokens_cap: null`, `max_tokens_insane_limit: 1000000000`.

## Deploy

| Step | Result |
|------|--------|
| Base | Live merged 168/170 md5 `910eb55e540a4f924427e4484313b3d8` |
| Backup | `/opt/cachedeep/backups/routing-proxy-api171-noclamp-20261127T133634Z/` |
| Live md5 | `fbc004aeb8ceec9d1bca01464b2bee9f` |
| Env | `CD_MAX_TOKENS_CAP=off` |

Prior backups retained: `routing-proxy-api171-20261127T133138Z/` (16k clamp era).

## Smoke (2026-11-27 ~13:36–13:37 UTC)

| Probe | HTTP | Notes |
|-------|-----:|-------|
| Loopback `max_tokens: 1000000` | **200** | `cap: off`; body `model: deepseek-v4.1-flash` (168 scrub); upstream eco |
| Loopback `max_tokens: 128000` | **200** | `cap: off` |
| Loopback `max_tokens: "not-a-number"` | **200** | `sanitized: 1` |
| Loopback `max_tokens: 1000000001` | **400** | `max_tokens_insane` |
| Public `api.cachedeep.com` `1e6` | **200** | `cap: off` |

## Merge notes

Patched atop live **API-168** (eco response rewrite) + **API-170** (force-pool ignore / CORS strip). Do not restore pre-168/170 overlays.

---
cursor:
  subagentId: "bc-29970155-3b54-56cf-8ef6-3ce9a8ec7fb3"
---

# Ship: API-181 — Network soft reliability (no Continue)

Updated: 2026-11-27 22:24 Asia/Taipei (UTC+8) · **LIVE**

## Goal

24h agent / Cursor runs without user-visible **Continue** from our edge. Extend API-174 soft retries with stream-friendly soft resume; bilingual CacheDeep soft copy only when exhausted. Never invent completions. Never leak OD.

## What shipped (atop API-174 + API-180)

| Piece | Behavior |
|-------|----------|
| Stream bootstrap | Peek first upstream byte **before** `writeHead`; on EOF/flap re-fetch New API (`CD_STREAM_BOOTSTRAP_RETRIES=2`) so channel switch can win without dropping the client turn |
| Mid-stream | No `res.destroy`. If no assistant deltas yet → one silent re-fetch into same response; else soft SSE `service_unavailable` + `[DONE]` |
| Soft errors ZH/EN | `Accept-Language` → `en` / `zh-Hans` / `zh-Hant`; body `message` + `message_en` + `message_zh`; `x-cd-soft-locale` |
| Preserved | API-174 retries · API-180 keepalive / SSE ka / `requestTimeout=0` · API-168/170/171/172 |

Headers: `x-cd-stream-resumed`, `x-cd-retryable`, `x-cd-soft-locale`, existing `x-cd-upstream-retried`.

## Deploy

| Item | Value |
|------|-------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api181-20261127T141615Z/` |
| Live `server.js` md5 | `fcb691878e451ce3afbdd1de24e8b524` (disk = container = store) |
| Marker | `/opt/cachedeep/config/API181-NETWORK-RELIABILITY.txt` |
| Lock | `/opt/cachedeep/config/VPS-OVERLAY-LOCK` used then released |
| Compose | `CD_STREAM_BOOTSTRAP_RETRIES=2` (+ API-174/180 envs) |

### Ops note (smoke)

Brief `new-api` stop used for bilingual soft-503 proof. Accidental `rest_model_ratio` during an earlier channel probe was **restored** (`ModelRatio` flash/eco **0.15** from api173 options backup). Channels `status=1`. Chat restore **200**.

## Smoke (2026-11-27 ~22:18–22:24 Asia/Taipei)

Disposable tokens `api181-smoke*` — **disabled + quota 0**; keys not stored.

| Probe | Result |
|-------|--------|
| Health | `upstream_retries=2`, `stream_bootstrap_retries=2`, `soft_locales=[en,zh-Hans,zh-Hant]`, API-180 ka knobs intact |
| `/internal/stream-survival?seconds=45` (in-container) | **200**; keepalives observed (~8 comments / 45s) |
| Public chat SSE zh-TW | **200** `text/event-stream`; `[DONE]`; no OD leak |
| Longer SSE (`max_tokens=256`) | **200** + `[DONE]` |
| Soft EN / zh-CN / zh-TW (new-api stopped) | **503** CacheDeep `service_unavailable` + `retryable:true` + dual messages + `x-cd-soft-locale` |
| Soft stream zh-CN | **503** JSON soft (pre-header) — no abrupt cut |
| Restore | new-api up; chat **200** “OK”; ModelRatio flash **0.15** |

## Docs / media

- `docs/network-reliability.md` — advantage vs resellers + soft-resume layers
- `docs/gateway-resilience.md` — related link to API-181
- `internal/routing-proxy/{server.js,docker-compose.yml,README.md}`
- `internal/proxy-coord-api181.md`
- Proofs: `media/network/api181-health.json`, `api181-survival-30s.json`, `api181-sse-chat-proof.json`, `api181-soft-bilingual.json`

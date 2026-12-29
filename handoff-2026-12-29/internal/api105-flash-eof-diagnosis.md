---
cursor:
  subagentId: "bc-c5271838-1752-5944-9f68-2a157500910b"
---

# API-105 — Flash HTTP EOF diagnosis

**Verdict: our side NO** — CacheDeep `/v1` path (Caddy → routing-proxy → New API → OD channel) is healthy. No SSE timeout/buffering bug found; no redeploy.

Client error: `provider=new-provider-5 model=deepseek-v4.1-flash` · `Response does not match the HTTP/1.1 protocol (Invalid EOF state)` · `retryable=false` · Cursor request id `74efb605-9a12-46c2-bd27-c8c0ddbdfa87`.

## Smoke (2026-11-18 ~04:57–05:00 UTC)

| Probe | Result |
|-------|--------|
| `GET https://api.cachedeep.com/v1/models` (no auth) | **401** Invalid token — edge + New API alive |
| `GET https://api.cachedeep.com/api/status` | **200** |
| `GET https://cachedeep.com/api/pay/health` | **200** `ok:true` (admin token present; Stripe configured) |
| Tiny **non-stream** chat (HTTP/1.1, user token on VPS) | **200** content `pong` (~1.9s) |
| Tiny **stream** chat (HTTP/1.1) | **200** SSE chunks + terminal `data: [DONE]` (~1.6s) |

Tokens/secrets: used VPS `/opt/cachedeep/secrets/newapi-admin.env` + SQLite token key on-box only; **not** pasted into chat/store.

## VPS containers

| Name | Status (at diag) | Notes |
|------|------------------|-------|
| `new-api` | Up 38h healthy | `:3001` |
| `cachedeep-routing` | Up 14h healthy | `:8788` |
| `cachedeep-opcpay` | Up ~25m healthy | `:8790` |
| `cachedeep-caddy` | **Recreated 04:55:00Z** | API-104 FE scrub `frontend-next-20261118-045435-api104scrub` via `docker compose up -d --force-recreate` |

## Logs (± window; New API clock = Asia/Taipei = UTC+8)

- **Cursor ids absent** on all containers (24h): `74efb605…` = **0**; `new-provider-5` = **0**.
- Last **2h** chat: **86× HTTP 200**; stream ends **72× `reason=done` / `stream_status=ok`**; **0** channel/upstream failures; **0** EOF/truncation on New API or routing.
- Last **24h** non-`done` streams: only **2× `client_gone`** (2026-11-17 ~14:58 UTC) with `context canceled`, `received=0` — client abort, not proxy cut.
- Routing logs: no error lines in window. Health: `ok`, upstream `http://new-api:3000`.
- Caddy warns in window: only diag curl `GET /v1` + `/v1/status` → `aborting with incomplete response` / `gzip: invalid header` (non-chat probes). **No** chat-stream aborts logged.

### Transient correlation (not a stuck defect)

Stream `…Yzvzv5Zr` (user 10 / token `1`, IP `58.82.201.75`): pre-consume **04:54:47Z**, New API completed **04:55:13Z** (`end_reason=done`, 26s, 4696 completion tokens) while **Caddy force-recreate StartedAt=04:55:00Z**. Edge TLS drop mid-SSE can surface to Cursor as **Invalid EOF** even when New API↔OD finishes cleanly. Traffic resumed successfully after recreate (dozens of later `done` streams).

## Channel / naming

| Item | Value |
|------|--------|
| New API channel | **id=1** `進階自訂` · type **58** · status **1** |
| Models | `deepseek-v4.1-flash`, `deepseek-v4.1-flash-eco` |
| Upstream base | `https://amr-link.open-design.ai` (OpenDesign AMR — not DeepSeek official direct) |
| `new-provider-5` | **Cursor-side** custom provider label — **not** a New API channel name |

Public model stays `deepseek-v4.1-flash`; routing may rewrite trivial prompts → eco (seen on diag smokes).

## Why not a CacheDeep path fix

- Streaming path already: Caddy `/v1*` `flush_interval -1`, 10m R/W timeouts, no gzip on `/v1*`; routing-proxy pipes SSE (`Readable.fromWeb` → `pipe`, no `arrayBuffer` for `stream:true`).
- Live HTTP/1.1 stream smoke closed with `[DONE]`.
- No evidence of systematic early close, buffering, or channel flap at time of failure.

**Fix applied:** none (would be fake).

**Ops note (optional follow-up, not done here):** FE `deploy-vps.sh` uses Caddy `--force-recreate`, which kills live API streams. Prefer symlink flip + `caddy reload` / recreate only when Caddyfile changes, especially while Cursor/`58.82.201.75` traffic is hot. Sibling API-104 scrub likely triggered the recreate window.

## Evidence paths

- This note: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api105-flash-eof-diagnosis.md`
- Prefs / live: `docs/vps-live.md`, `docs/routing-sidecar-plan.md`, `preferences.md`
- FE deploy recreate: `internal/cachedeep-web/scripts/deploy-vps.sh` (`docker compose up -d --force-recreate`)
- Live Caddy `/v1*` block: `/opt/cachedeep/caddy/Caddyfile`
- Routing stream pipe: `internal/routing-proxy/server.js`

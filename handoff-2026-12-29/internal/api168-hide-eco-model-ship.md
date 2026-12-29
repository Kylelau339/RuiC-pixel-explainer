---
cursor:
  subagentId: "bc-f443aed0-d934-5a97-a8de-a74e0a889476"
---

# Ship: API-168 — Hide eco model id in responses

Updated: 2026-11-27 (Asia/Taipei) · **LIVE**

## Goal

Responses must never show `deepseek-v4.1-flash-eco`. Clients always see public id `deepseek-v4.1-flash` (prefs: one public model).

## Change

| Piece | Detail |
|-------|--------|
| File | `internal/routing-proxy/server.js` |
| Non-stream | `scrubResponseModelJson` rewrites top-level `model` (`…-eco` → flash) before `content-length` |
| Stream | line-buffered SSE scrubber (`createEcoModelScrubber`) replaces eco id / `"model":"…-eco"` across chunk boundaries |
| Unchanged | Request rewrite still sends eco upstream; `x-cd-upstream-model` / `x-cd-route-pool` stay for ops |

## Deploy (merge-safe)

| Piece | Action |
|-------|--------|
| Backup | `/opt/cachedeep/backups/routing-proxy-api168-20261127T133354Z/` |
| Merge | Live base already had **API-171** `max_tokens` clamp; scrub patched on top (did **not** wipe sibling live patches). Store mirror also keeps in-progress **API-170** force-pool/CORS helpers for sibling merge. |
| Live | `/opt/cachedeep/routing-proxy/server.js` → image rebuild → `cachedeep-routing` recreate |
| FE | not touched |

## Smoke (loopback `:8788`)

Disposable tokens `api168-smoke` / `api168-smoke2` — disabled + quota 0 after probes; keys never stored.

| Check | Result |
|-------|--------|
| Prompt `hi` non-stream | **200**; `x-cd-route-pool: text_simple`; `x-cd-upstream-model: deepseek-v4.1-flash-eco`; body `model=deepseek-v4.1-flash`; `eco_in_body=false` |
| Same + `stream:true` | **200**; same route headers; SSE `models=['deepseek-v4.1-flash']`; `eco_in_stream=false` |
| Re-smoke after sibling merge on disk | Same pass (eco upstream, public `model` only) |

## Docs

- `docs/api-security-audit.md` — eco leak → **Fixed (API-168)**
- `internal/routing-proxy/README.md` — API-168 bullet

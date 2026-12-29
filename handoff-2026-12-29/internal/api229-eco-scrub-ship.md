---
cursor:
  subagentId: "bc-4a5c9b89-be9d-50e1-b680-9bea79cd31fc"
---

# API-229 — hide eco from all customer-visible model surfaces

Updated: 2026-11-29 22:28 Asia/Taipei · LIVE

## Scope

Only eco scrub regression. Did **not** touch customer low-balance / 502 mapping.

## Root cause

`chat/completions` already rejected direct `deepseek-v4.1-flash-eco`, but generic heavy relay paths (`/v1/responses`, `/v1/completions`, etc.) still bypassed that guard and could forward customer-supplied internal model ids. API-168 scrubbed response bodies, but request-path enforcement was incomplete.

## Code

Repo file changed:
- `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js`

Live file updated:
- `/opt/cachedeep/routing-proxy/server.js`

## Change

Added `enforcePublicModelBody(raw)` in routing-proxy and applied it to **all** customer-facing JSON model paths:
- reject explicit `deepseek-v4.1-flash-eco` with 400 `Unknown model. Use deepseek-v4.1-flash.`
- normalize non-public customer `model` fields to public `deepseek-v4.1-flash`
- keep existing API-168 response scrub (`eco -> flash`) for JSON/SSE bodies
- keep `/v1/models` filtering to public flash only

## Live deploy

- rebuilt + recreated Docker service `cachedeep-routing`
- post-deploy health green on `http://127.0.0.1:8788/health`

## Smoke

Loopback live smoke on VPS with active API key:

1. `GET /v1/models` → only `deepseek-v4.1-flash`; `eco_visible=false`
2. `POST /v1/responses` with `model=deepseek-v4.1-flash-eco` → **400** invalid_request_error
3. `POST /v1/chat/completions` with public flash routed upstream to eco (`x-cd-upstream-model: deepseek-v4.1-flash-eco`) → body still returns `model: deepseek-v4.1-flash`

## Protect list

Untouched.

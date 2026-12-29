---
cursor:
  subagentId: "bc-a2fef1c5-3e41-5bb6-a9f3-0b286b3bfa23"
---

# Launch gaps leftover — ship note

Date: 2026-11-15 (Asia/Hong_Kong) · Plan artifact not edited.

## Green

| Item | Proof |
|------|-------|
| Flash billing **$0.15 / $0.60 / Cache Read $0** | New API `ModelRatio[flash]=0.15`, `CompletionRatio=4`, `GroupRatio.default=0.5`, promo `CacheRatio[flash]=0` |
| Promo CacheRatio sync | Fixed sidecar `CD_NEWAPI_BASE=http://new-api:3000` (shared Docker network). Toggle OFF→0.02 / ON→0; `billing_hook.last_error=null` |
| Eco not on pricing / models | `pricing.json` public flash only; proxy strips eco from `GET /v1/models`; direct eco call → 400 |
| Channel smoke | Channel id 1 `進階自訂` models flash+eco, key present, base `https://amr-link.open-design.ai`. `POST /v1/chat/completions` → 200 local + public |
| Routing MVP | `cachedeep-routing` :8788; Caddy `api…/v1*` → proxy. Trivial → `text_simple`/`eco`; vision ask → `vision`/`flash` + `x-cd-vision-hint` |
| OPCPay settle → wallet | Simulated `settlePaid` 50 Deep → invitee quota **+2_500_000** (`add_quota` OK with admin PAT) |
| Free-card grant | Inviter (user 3) got `fc_…` held → activate → `active` ends +3d |

## Still blocked / needs Kyle

| Item | Blocker |
|------|---------|
| Real Alipay charge | Must open `purchase_url` and pay; page return ≠ PAID. Simulate settle ≠ merchant money. |
| Separate eco / vision upstreams | One channel / one upstream URL today — model rewrite only |
| Postgres / Redis | Still SQLite |
| Console redeem / Stripe / inbox | Still mock/stub |
| PAT scopes | Expanded on VPS for this smoke (`api_key:*`, `channel:*`); keep in mind if regenerating PAT |

## Ops changes on VPS

- `/opt/cachedeep/opcpay-sidecar/docker-compose.yml` — join `new-api_new-api-network`, `CD_NEWAPI_BASE=http://new-api:3000`
- `/opt/cachedeep/routing-proxy/` — new container `cachedeep-routing`
- `/opt/cachedeep/caddy/Caddyfile` — `handle /v1*` → `:8788`; restored `handle /api/site-config*` → sidecar (was missing → HTML SPA fallthrough)
- New API options updated (ratios + group)
- Smoke users/tokens: `launch-invitee` (id 4), tokens `launch-gaps-smoke*` — safe to delete later

## Docs touched

- `docs/frontend-status.md`, `docs/roadmap.md`, `docs/customer-dashboard-plan.md`, `docs/vps-live.md`, `docs/routing-sidecar-plan.md`
- `preferences.md` (routing MVP one-liner)
- Store mirrors: `internal/config/site.json`, `billing-override.json`, `internal/opcpay-sidecar/docker-compose.yml`, `internal/caddy-Caddyfile.prod`, `internal/routing-proxy/`

## First paying user — blunt verdict

**API path is green** (key + channel + completion + list price ratios + promo cache $0 + server model rewrite).

**Money path code is green** (admin credit + free-card); **real Alipay not proven** — first real payer still the first merchant-money proof.

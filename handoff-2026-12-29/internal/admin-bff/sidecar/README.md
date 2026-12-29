# Routing sidecar (stub)

Smart routing for CacheDeep public model **`deepseek-v4.1-flash`**.

Durable plan: [`docs/routing-sidecar-plan.md`](../../../docs/routing-sidecar-plan.md)

## Decision order

1. Images / vision-capability ask → **`vision`** (hard; reply yes + upload invite)
2. Else ComplexityScore `S` → `S < T_simple` → **`text_simple`**, else **`text_full`**
3. Scorer error → **`text_full`** (fail-open)
4. Same-session **downgrade allowed** (simple after full OK); sticky stays **within** chosen pool

## Modules

| File | Role |
|------|------|
| `score.js` | ComplexityScore v1 + vision detect |
| `sticky.js` | In-memory + Redis interface; sticky on first success |
| `pools.js` | `text_simple` / `text_full` / `vision` account pick |
| `middleware.js` | `decideRequest` + Connect-style sketch |
| `config.js` | Admin toggles: `T_simple`, sticky TTL, `enable_heuristic` |
| `metrics.js` | Decision logs + counters for post-live tune |
| `failover.js` | Legacy primary/backup circuit (still exported) |
| `index.js` | Public exports + CLI smoke |
| `score.test.js` | Unit tests (trivial / code / vision / sticky) |

## Run

```bash
cd internal/admin-bff
node sidecar/index.js          # smoke samples
node --test sidecar/score.test.js
```

Admin settings (BFF):

- `GET /api/admin/routing/settings`
- `PUT /api/admin/routing/settings` — body `{ enable_heuristic, T_simple, sticky_ttl_seconds, weights? }`
- `GET /api/admin/routing/metrics` — counter snapshot + tune hints

## Admin UI notes

Ops → **Routing** (stub fields until live):

| Control | Default | Effect |
|---------|---------|--------|
| Enable heuristic | on | Off → always `text_full` (vision rule still on) |
| T_simple | 40 | Score below → `text_simple` |
| Sticky TTL (s) | 3600 | Sliding Redis/memory TTL |

Do not show pool names to customers. Never display upstream API keys.

## Credentials

- Unlock plaintext only via `lib/vault.js` → `unlockForSidecar(slot)` in-process
- Mock `acct_*` ids have no keys (channel wiring on VPS)

## Status

**Stub / design + unit tests.** Ready to wire on VPS behind New API; not production traffic yet.

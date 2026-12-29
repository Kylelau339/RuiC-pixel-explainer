---
cursor:
  subagentId: "bc-e2a6981f-26e1-5f18-85a9-b0701f334165"
---

# API-80 — Stripe order method label

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Todos

| id | Status |
|----|--------|
| `pending-rail` | **done** |
| `fe-sync` | **done** |
| `deploy-smoke` | **done** |

## Root cause (confirmed)

`GET /pending-purchases` omitted `rail`; `syncPendingOpcOrders` forced every unsettled row to `method: opcpay` + `ord_opc_…`, then `mergeOrders` overwrote the real Stripe checkout row while still `pending`.

## Fix

### Sidecar `internal/opcpay-sidecar/server.js`

`GET /pending-purchases` now returns per intent:

- `rail: "stripe" | "opcpay"`
- `gross_usd` (stripe charge) / `gross_cny` (opcpay)

Image rebuild required (server.js is baked, not volume-mounted).

### FE `internal/frontend-template/volt/console-app.js` → `cachedeep-web/public/volt/`

- Extras from pending use `rail` → `method` + `ord_stripe_` / `ord_opc_`
- Never `startOpcPoll` for Stripe (webhook settles)
- TTL expire remains OPCPay-only
- `mergeOrders`: never let an opcpay stub clobber existing `method: "stripe"`
- Cache-bust `console-app.js?v=api80-01`

### Docs

`docs/stripe-integration.md` — one-liner that pending-purchases includes `rail`.

## Deploy

| Piece | Stamp / note |
|-------|----------------|
| Frontend (our cutover) | **`frontend-next-20261117-015806-api80`** (full volt=27; not partial) |
| Live now | Parallel **`frontend-next-20261117-022147-api81b`** currently owns `frontend-live`; **API-80 patches retained** in live `console-app.js` (`methodRank`, rail extras, merge guard). Cache-bust tip is `?v=api81-settings-01`. |
| Sidecar | image rebuilt + `docker compose up -d --force-recreate` · container has `gross_usd` / rail map |
| Live console | `https://cachedeep.com/console/` — Stripe order-method fix present in served JS |

## Smoke (configured)

1. Dry Stripe Checkout for smoke user → unsettled intent persisted.
2. `GET /api/pay/pending-purchases` → `rail: "stripe"`, `gross_usd: 3.09`.
3. Console Credits after session hydrate + reload → row:

   - id `ord_stripe_…` (not `ord_opc_stripe_…`)
   - 方式 **Stripe**
   - 狀態 確認中

| File |
|------|
| `/cursor/stores/self/media/console/stripe-order-method-orders.png` |
| `/cursor/stores/self/media/console/stripe-order-method-detail.png` |
| `/cursor/stores/self/media/console/stripe-order-method-credits.png` |

## Files touched

- `/cursor/stores/self/internal/opcpay-sidecar/server.js`
- `/cursor/stores/self/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/self/internal/frontend-template/console.html`
- `/cursor/stores/self/internal/cachedeep-web/public/volt/console-app.js`
- `/cursor/stores/self/internal/cachedeep-web/public/console.html`
- `/cursor/stores/self/docs/stripe-integration.md`
- `/cursor/stores/self/internal/api80-stripe-order-method-ship.md` (this note)
- media screenshots above

## Notes

- Plan file not edited.
- No secrets in chat/store.
- Store + VPS only (no app git PR).
- Parallel landing workers: used **full** Next export stamp to avoid API-77 partial-volt poison.

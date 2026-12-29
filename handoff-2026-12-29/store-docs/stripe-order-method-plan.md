---
name: Stripe order method
overview: Fix Credits order history mislabeling Stripe checkouts as OPCPay by threading `rail` through pending-purchases and stopping syncPendingOpcOrders from overwriting Stripe rows.
todos:
  - id: pending-rail
    content: Expose rail on GET /pending-purchases
    status: pending
  - id: fe-sync
    content: Fix syncPendingOpcOrders + mergeOrders Stripe preservation
    status: pending
  - id: deploy-smoke
    content: Full FE+sidecar deploy; smoke Stripe row label
    status: pending
isProject: false
---
# Fix Stripe orders showing as OPCPay

## Root cause
Checkout correctly inserts `method: "stripe"` / `ord_stripe_…` in [`console-app.js`](/cursor/stores/self/internal/frontend-template/volt/console-app.js) (~2500). Sidecar also saves the intent with `rail: "stripe"`.

But `GET /pending-purchases` returns **all** unsettled intents **without** `rail`, and `syncPendingOpcOrders` rebuilds every row as:

- `id: ord_opc_${key}` → matches Kyle’s `ord_opc_stripe_…`
- `method: "opcpay"` → 「方式」shows OPCPay

`mergeOrders` then merges on `idempotencyKey` and overwrites the Stripe row while status is still `pending`.

```mermaid
sequenceDiagram
  participant FE
  participant Sidecar
  FE->>FE: unshift method stripe
  FE->>Sidecar: POST /stripe/checkout
  Sidecar->>Sidecar: saveIntent rail stripe
  FE->>Sidecar: GET /pending-purchases
  Sidecar-->>FE: pending without rail
  FE->>FE: syncPendingOpcOrders forces opcpay
```

## Fix (concrete)
1. **Sidecar** [`server.js`](/cursor/stores/self/internal/opcpay-sidecar/server.js) pending-purchases map: add `rail: i.rail === "stripe" ? "stripe" : "opcpay"` (and pass through `gross` / charge USD for stripe if useful).
2. **FE** `syncPendingOpcOrders` in [`console-app.js`](/cursor/stores/self/internal/frontend-template/volt/console-app.js):
   - Build extras from `rail` → `method: stripe|opcpay`, id prefix `ord_stripe_` vs `ord_opc_`.
   - Never start `startOpcPoll` for Stripe rows (webhook settles; page return ≠ paid).
   - TTL expire loop: apply per-rail or only opcpay poll TTL; Stripe pending can stay pending until webhook / separate handling without Alipay poll.
   - `mergeOrders`: when merging same key, do not let an opcpay stub clobber an existing `method: "stripe"` (prefer explicit rail / higher-specificity method).
3. Sync template → [`cachedeep-web/public/volt`](/cursor/stores/self/internal/cachedeep-web/public/volt/); redeploy **full** FE + sidecar (API-77 lesson).
4. Smoke: start Stripe checkout → order row shows **Stripe** / `ord_stripe_…` after return/reload; OPCPay Alipay path unchanged.

## Out of scope
Pricing Deep-note delete (API-78) and landing features layout (API-79) stay on their workers.

## Verify
Screenshot Credits 訂單紀錄 after Stripe click/return → `/cursor/stores/self/media/console/stripe-order-method-*.png`. Update [`docs/stripe-integration.md`](/cursor/stores/self/docs/stripe-integration.md) one line on pending-purchases `rail`.

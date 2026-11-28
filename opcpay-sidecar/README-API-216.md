# API-216 — Admin finance XSS / order-id charset (P0 #3)

## Fix
- `lib/order-id-validate.js`: `[A-Za-z0-9_-]{1,64}` for client `code` / `idempotency_key`
- `server.js`: gate purchase/stripe/transaction/query/consume/redeem-record/redeem
- `lib/store.js`: `recordRedeemOrder` + safe `toConsoleOrder` display
- Admin FE: `escapeHtml` on finance table, drawer, user orders
- CSP: Report-Only → enforce (GTM/Turnstile allowed)
- Data: neutralize poisoned redeemCode/note/idempotencyKey (no row deletes)

## VPS note
Do not deploy this `server.js` over a mid-restore crash-loop. Prefer lib-first (`order-id-validate.js` + `store.js`) then server.js when opcpay is healthy.

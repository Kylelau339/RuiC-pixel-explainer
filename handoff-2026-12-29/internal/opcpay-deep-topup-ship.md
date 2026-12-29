---
cursor:
  subagentId: "bc-95982283-ae2c-558c-b2db-712c83a98a0b"
---

# OPCPay Deep top-up — ship notes

## Done

| Piece | Location |
|-------|----------|
| Sidecar source mirror | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/` |
| VPS deploy | `/opt/cachedeep/opcpay-sidecar` · Docker `cachedeep-opcpay` healthy |
| Secrets (names only) | `/opt/cachedeep/secrets/opcpay.env` → `opcpay_api_key`; `/opt/cachedeep/secrets/opcpay-session.env` → `CD_PAY_SESSION_SECRET` |
| Caddy | `cachedeep.com/api/pay*` + `api.cachedeep.com/pay*` → `127.0.0.1:8790` |
| Console UI | `internal/frontend-template/console.html` + `volt/console-payments.js` + `volt/console-app.js` (live on VPS) |
| Admin finance | `volt/admin.js` merges `GET /api/pay/admin/orders` |
| Docs | `docs/opcpay-integration.md`; prefs + `docs/finance-opcpay.md` + `docs/vps-live.md` updated |

## Live `product()` (2026-11-15)

CacheDeep QUANTITY/POINT packs: 30/50/100/500/1000 Deep at ¥20 / 33.5 / 66 / 330 / 665. `transaction_query` + `consumption` enabled. Snapshot: `internal/opcpay-sidecar/data/product-discovery.json`.

## URLs

- https://cachedeep.com/api/pay/health
- https://cachedeep.com/api/pay/product
- https://api.cachedeep.com/pay/health
- https://cachedeep.com/console.html#credits
- https://cachedeep.com/admin.html#finance

## Not done / constraints

- No CacheDeep GitHub repo on Kyle’s account → no PR opened (store + VPS are source of truth).
- Real Alipay payment not exercised (would charge); settlement path unit-tested via live product/access/session only.
- New API wallet credit still local sidecar ledger + console localStorage until New API top-up API is wired.

---
cursor:
  subagentId: "bc-817bd741-931f-575f-bd01-990ecad3a05e"
---

# Admin finance charts + orders — ship

## Outcome

API-41 Admin Finance delivered in Project store (Admin shell, not customer console). No git `repoUrl` on this run → no PR (same as prior Admin Phase 1 handoff).

## Locked economics (verified)

| Pack Deep | CNY | Fee 1% | Net | USD ledger |
|-----------|-----|--------|-----|------------|
| 30 | 20 | 0.20 | 19.80 | $3 |
| 50 | 33.5 | 0.34 | 33.16 | $5 |
| 100 | 66 | 0.66 | 65.34 | $10 |
| 500 | 330 | 3.30 | 326.70 | $50 |
| 1000 | 665 | 6.65 | 658.35 | $100 |

`OPCPAY_FEE_RATE = 0.01`; Stripe fee stub returns `0` until `% + fixed` plugged.

## Paths

| Deliverable | Absolute path |
|-------------|---------------|
| Prefs lock | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md` |
| Finance doc | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/finance-opcpay.md` |
| Constants | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/finance-constants.js` |
| Admin UI | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/admin.html` |
| Admin JS/CSS | `.../volt/admin.js`, `.../volt/admin.css` |
| Screenshots | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/finance-*.png` |

## UI surfaces

- **Finance** tab: KPI strip (MTD gross/fee/net, Deep sold, USD ledger)
- Charts with hover tooltip: revenue over time, cost vs net (stacked), pack mix
- Orders table + detail drawer; filter All / OPCPay / Stripe
- Mock seed in `localStorage` + manual add form; optional merge of live `GET /api/pay/admin/orders` when sidecar present (sibling wire)

## Screenshots

- `finance-overview.png` — KPIs + 3 charts + orders
- `finance-chart-hover.png` — tooltip Gross ¥665 / Fee ¥6.65 / Net 658.35
- `finance-order-drawer.png` — ord_mock_002 breakdown
- `finance-rail-stripe.png` — Stripe filter ($13 MTD, stub fee $0)

## Local verify

```bash
python3 -m http.server 8765 --bind 127.0.0.1 -d internal/frontend-template
# open http://127.0.0.1:8765/admin.html#finance
```

## Notes

- Plan file not edited.
- Sibling work preserved: 公告／優惠 tab, `mergeLiveOpcPayOrders`, `opcpay-sidecar/lib/finance.js` mirrors constants.
- No Vercel deploy this run (prefs: verify first; no linked repo).

# Stripe integration plan (CacheDeep) — superseded

Implemented: see **[`stripe-integration.md`](./stripe-integration.md)**.

## Products
- **Payments:** Stripe Checkout (hosted) for Deep packs
- **Invoicing:** Checkout receipts + `invoice_creation` + Dashboard branding; B2B API invoices later

## Security
- Secret keys only in `/opt/cachedeep/secrets/stripe.env`
- Never paste live keys in chat; **rotate if exposed**
- Publishable key is public; secret + webhook secret server-only

## Flow
1. User picks Deep pack → Stripe
2. Sidecar creates Checkout Session (`mode=payment`, metadata userId/deep/packId/rail)
3. Webhook `checkout.session.completed` → credit New API wallet (`rail=stripe`)
4. Alipay/OPCPay remains parallel rail

## MCP
Connect the CacheDeep Stripe account in Cursor MCP (not Shopshift sandbox) before live Dashboard API tools.

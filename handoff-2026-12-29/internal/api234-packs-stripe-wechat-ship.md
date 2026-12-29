---
cursor:
  subagentId: "bc-75ad64f4-d786-5bc8-a1f1-e669e228a28c"
---

# API-234 — Pack ladder (10 Deep ¥7.8) + Stripe HKD WeChat

Updated: 2026-11-30 (Asia/Hong_Kong) · **LIVE · smoke-proven**

## Pack table (locked, max 5)

| Deep | OPCPay CNY (Alipay) | Live `sku_id` | Stripe Checkout HKD (`deep×0.1×1.03×7.8`) |
|------|---------------------|---------------|-------------------------------------------|
| **10** | **¥7.8** | **`S0806000217873345`** (existing Dashboard slot) | **HK$8.03** |
| 30 | ¥20 | `S0806000214843932` | HK$24.10 |
| 50 | ¥33.5 | `S0806000214843933` | HK$40.17 |
| 100 | ¥66 | `S0806000214843934` | HK$80.34 |
| 500 | ¥330 | `S0806000214843935` | HK$401.70 |

- **Removed:** 1000 Deep.
- **OPCPay:** Kyle reused the same 5-SKU slot as 10 Deep · ¥7.8 — app does **not** create OPCPay products.
- **Stripe FX:** locked **`HKD_PER_USD = 7.8`** (near HKD peg; not live FX). USD face = `deep×0.1×1.03`; Checkout = face×7.8 HKD. Never CNY on Stripe.
- **WeChat:** enabled on HKD Checkout (`card` + `wechat_pay`).

## Smoke proof

| Check | Result |
|-------|--------|
| OPCPay `S0806000217873345` purchase | **READY** + QR; `transactionQuery` **UNKNOWN** (unpaid expected) |
| Stripe 10 Deep session | **currency=`hkd`**, **amount_total=803** (HK$8.03) |
| Session `payment_method_types` | **`["card","wechat_pay"]`** |
| Live `/api/pay/stripe/status` | `currency:hkd`, packs show `chargeHkd`, WeChat note present |

Artifacts:

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api234b-hkd-smoke-proof.json`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api234b-hkd-smoke-proof.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api234-smoke-proof.json` (earlier OPCPay + USD probes)
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api234-product-json.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api234-stripe-status-json.png`
- Credits pack-tile UI still needs login (`api234-credits-login-wall.png`)

## Deploy

| Item | Value |
|------|-------|
| Host | `root@83.229.125.201` |
| Backup | `/opt/cachedeep/backups/api234b-20261130T115648Z/` |
| Marker | `/opt/cachedeep/config/API234B-STRIPE-HKD-WECHAT.txt` |
| Sidecar | rebuilt + recreate `cachedeep-opcpay` |
| FE stamp | `api234b` |

## Bugbot follow-ups (fixed)

| Issue | Fix |
|-------|-----|
| Admin treated Stripe `HKD` as CNY (¥ / $0 KPI) | `admin.js`: `moneyHkd`, aggregate `HKD` into Stripe gross, KPI/charts use HKD |
| Stale `i18n.js?v=api209d` blanked `{hkd}` amounts | `console-app.js` import → `i18n.js?v=api234b` |

## PR

[#26](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/26) · `cursor/api234-packs-stripe-wechat-a28c` (no merge)

## Dashboard

WeChat Pay should stay enabled under Stripe Payment methods. Managed Payments stays off for digital Deep Checkout (`managed_payments.enabled=false` in code).

---
cursor:
  subagentId: "bc-1b7cc581-e2c1-5208-b986-9fbd12e79f17"
---

# API-231 — Void returned OPCPay order from Admin ledger

**When:** 2026-11-29 ~23:26 Asia/Taipei  
**Order:** `ord_opc_purchase_mwjcz6ar_0deyqaf9`  
**Protect list:** untouched (no quota claw).

## Order facts

| Field | Value |
|-------|--------|
| Created | 2026-11-16T14:36:18.844Z (= 2026/11/16 22:36:18 Asia/Taipei) |
| Pack | 30 Deep · ¥20.00 · fee ¥0.20 · net ¥19.80 · $3.00 |
| Rail | opcpay · was `paid` |
| Alipay tradeNo | `2026111622001498031454292621` |
| **User** | `cd_uid_10` → **kylelau340** (protect) |
| **Deep grant** | **Yes — 30 Deep** recorded in `credits.json` → `creditedKeys.purchase_mwjcz6ar_0deyqaf9` at settle time |

## Action taken (live only — no code PR)

1. Backup: `orders.json.bak-api231-void-*`
2. **Removed** order from `/opt/cachedeep/opcpay-sidecar/data/orders.json` (Admin `/api/pay/admin/orders` no longer lists it; count 11).
3. Quarantine copy kept at  
   `opcpay-sidecar/data/quarantine/api231-void-returned/ord_opc_purchase_mwjcz6ar_0deyqaf9.json`  
   with `status: void`, reason `customer_returned_opcpay_api231`.
4. Intent `cd_uid_10::purchase_mwjcz6ar_0deyqaf9` marked `VOID_RETURNED` (audit).
5. **Left alone:** New API quota for uid 10 (`9034258` unchanged); `credits.json` `creditedKeys` kept so settle-recover cannot double-credit.

## Revenue / Admin UI

- Finance KPIs only count `status === "paid"` → this row no longer contributes.
- Order absent from Admin finance feed (verified via admin orders API).

## Not done (by design)

- No Deep clawback from kylelau340 (protect + Kyle: hide ledger only).
- No code branch (live ledger op sufficient).

---
cursor:
  subagentId: "bc-4d2e95a1-ce23-56ca-a590-1efc285e73d7"
---

# Plan: Admin orders user + gift tracking (API-240)

## Problem

Admin Finance 訂單 shows ORDER/TIME · PACK · money · RAIL but **no user**. Ops cannot answer「邊個貨金」「首充有冇追蹤」「邊個送俾邊個」for rows like `ord_ftb_184` + sibling OPCPAY.

## Data already present

| Field | Where |
|-------|--------|
| `userId` (`cd_uid_<id>`) | every finance order from `settlePaid` / bonuses / invite ledger |
| Paid rails | `opcpay` / `stripe` |
| Organic +10 | `rail=first_topup_bonus`, id `ord_ftb_<uid>` |
| Invite dual +5 / tiers | `rail=invite_success_inviter|invitee|invite_tier_*`, keys encode invitee/inviter |
| Crossing snapshot | paid order `inviteCrossingSnapshot` |

Missing on write (fix): `relatedOrderId` on bonus; explicit `inviterId`/`inviteeId`/`parties` on invite reward orders. Enrichment on **read** recovers historical rows.

## Smallest path

1. **`lib/admin-orders-enrich.js`** — batch New API user lookup; attach `user{id,username,email}`; infer `relatedOrderId` for `first_topup_bonus` / invitee bonus (same user, paid rail, crossing or nearest prior paid); parse invite keys + `invite-ladder.json` relations → `parties{from,to}`.
2. **`GET /admin/orders`** — enrich; support `q`/`keyword` filter on username/email/id.
3. **Write path** — `grantFirstTopupBonus({ relatedOrderId })`; invite `appendOrder` stores `inviterId`/`inviteeId`/`parties`.
4. **Admin UI** — 用戶 + 關聯/贈送 columns, search, drawer 繁中; keep money + rails.

## Out of scope

No peer-to-peer「贈送 Deep」wallet transfer exists — invite ladder rewards are the gift path. Do not invent a new gift product.

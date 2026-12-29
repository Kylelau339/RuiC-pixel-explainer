---
cursor:
  subagentId: "bc-55ff9945-dab8-5581-b2fc-47f256db5576"
---

# Redeem / 兌換碼 — current behavior

## Verdict

Codes are **New API redemptions**: admin mints N distinct keys (shared `name` label), each code is **one-shot globally** (`used_user_id` / status used). Console redeems via live `POST /api/user/topup`. There is **no** “one account once per named batch/campaign” guard. `名稱` (e.g. 大肥魚) is a **label on create**, not a per-user quota key. “Once” today means **(a) each physical code once globally**, not **(b) one code from a named batch per user**.

---

## 1. Admin create flow (UI + API)

**UI** — Admin → 兌換碼 panel (`data-panel="redeem"`):

| Field | Control | Notes |
|-------|---------|--------|
| 面額 Deep | `#rDeep` / `name=deep` | Face value in Deep |
| 數量 | `#rCount` / `name=count` | 1–100 |
| 名稱（≤20） | `#rName` / `name=name` | Default `cd`; this is the New API `name` |
| 備註 | `#rNote` / `name=note` | FE sends it; sidecar only uses it as **name fallback** |

List table columns: Code / Deep / 狀態 / 使用者 / revoke — **name is not shown** in the table.

**Path:** `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/admin.html` (mirrored in cachedeep-web)

**FE submit** → `payAdminFetch("/admin/redemptions", { deep, count, name, note })`  
`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/admin.js`

**Sidecar** `POST /api/pay/admin/redemptions` → `createRedemptions` → New API:

```
POST /api/redemption/  body: { name, count, quota, expired_time }
```

quota = Deep × 50 000 (`QUOTA_PER_DEEP`). List/revoke: `GET/POST …/admin/redemptions`, `POST …/:id/revoke` (status→2 or DELETE).

---

## 2. Console user redeem flow

**UI:** 控制台 → 餘額 → always-visible「兌換碼」block (`#redeemForm` / `#redeemCode`).

**Handler:**

1. Require login + **verified email**
2. `redeemTopupCode(code)` → New API `POST /api/user/topup` `{ key }`
3. On success: clear input; build local order; `POST /api/pay/redeem-record` (order history only)
4. Refresh balance; append `redeemHistory`; flash `兌換成功 +N Deep`

Credit happens in **New API wallet**, not sidecar `creditedKeys`. Sidecar record is bookkeeping (idempotent `redeem:<userId>:<CODE>`).

Key files:

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/console-api.js` — `redeemTopupCode`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/console-app.js` — form submit
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/console-payments.js` — `recordRedeemOrder`
- Template twin: `…/internal/frontend-template/…`

---

## 3. Single-use model

| Layer | Behavior |
|-------|----------|
| New API code row | `status` unused(1) / revoked(2) / used(3); `used_user_id`, `redeemed_time` → **one physical code, one redeemer** |
| Batch create | `count` mints **many distinct keys** sharing the same `name` |
| Sidecar `redeem-record` | Dedupes **order rows** per user+code; does not enforce New API redeem |
| Campaigns tab | Separate Admin stub (pricing badges); **not** wired to redemption `name` |

No code path checks “has this user already redeemed any code with name X?”

---

## 4. New API integration (live)

| Action | Call |
|--------|------|
| Create / list / revoke | Admin PAT → `/api/redemption/` via sidecar `lib/newapi.js` |
| User redeem | User session → `/api/user/topup` `{ key }` (browser → New API, often same-origin `/api/*`) |

Shipped note: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/admin-real-data-ship.md` (smoke: create 5 Deep → topup → +250000 quota).

Legacy localhost **admin-bff** still has mock `/api/admin/redemption/codes`; production Admin uses **opcpay-sidecar**, not that BFF.

---

## 5. Fields vs “one account once” / 大肥魚

| Concept | Exists? | Role |
|---------|---------|------|
| `name` / 名稱 (≤20) | Yes | Label on mint; mapped in `publicRedemption`; UI create only (not list column) |
| `note` | Form only | Fallback for `name`; not a separate New API field in mapping (`note: row.name`) |
| `count` | Yes | Batch size of distinct codes |
| `expired_time` | API yes | Optional on create; Admin form does not expose it |
| `used_user_id` / status used | Yes | Global single-use of that key |
| Campaign / batch-per-user once | **No** | — |
| `creditedKeys` | Yes, elsewhere | Welcome (`welcome:<userId>`) + payment settle idempotency — **not** redeem codes |

Screenshot 「名稱」like 大肥魚 = Admin create field `#rName`, stored as New API redemption `name` for that mint batch.

---

## Gaps vs “one account can only use once”

| Interpretation | Today | Gap |
|----------------|-------|-----|
| **(a)** Each physical code once globally | Implemented by New API | None for that meaning |
| **(b)** One redeem from a named batch/campaign per account | Not implemented | Same user can redeem many unused codes that share `name` (e.g. all「大肥魚」) |

If product intent is (b), need new enforcement (sidecar or New API): on topup success or pre-check, block if user already used any code with that `name` (or an explicit campaign id). Today `name` is metadata only.

---

## Snippet anchors

```613:640:/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/newapi.js
export function publicRedemption(row) {
  // status 3 || used_user_id → "used"; name from row.name
}
```

```670:685:/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/newapi.js
export async function createRedemptions(opts = {}) {
  // POST /api/redemption/ { name, count, quota, expired_time }
}
```

```565:572:/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/console-api.js
// redeemTopupCode → POST /api/user/topup { key }
```

```852:863:/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/admin.html
<!-- 面額 / 數量 / 名稱（≤20） / 備註 -->
```

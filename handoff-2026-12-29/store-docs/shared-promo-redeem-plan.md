---
todos:
  - id: promo-lib
    status: in_progress
    content: 'Sidecar promo.js store + grant (once/user, max_uses, creditNewApiDeep)'
  - id: promo-api
    content: POST /api/pay/redeem + admin promos list/create/revoke
    status: pending
  - id: admin-ui
    content: Admin 共用兌換碼 form + list; keep New API one-shot secondary
    status: pending
  - id: console-redeem
    content: 'Console: sidecar promo first, New API topup fallback'
    status: pending
  - id: ship-smoke
    content: VPS sidecar+FE reload; feiyu666 smoke + screenshots + ship note
    status: pending
name: Shared promo redeem
overview: 'Add sidecar-owned shared promo codes (custom string like feiyu666): up to N total redemptions, each CacheDeep account once, credited via creditNewApiDeep. Keep existing New API one-shot hex codes as a fallback path.'
isProject: false
---
# Shared promo code (once per account)

## Current vs goal

| Today (New API) | You want |
|-----------------|----------|
| Admin mints N **random 32-char** keys | One **custom** string e.g. `feiyu666` |
| Each key dies after **one** redeem globally | Same string redeemable by **many** accounts |
| `名稱` is only a label | **Per-account once** on that string; total cap e.g. 100 |

New API [`Redeem`](https://github.com/QuantumNous/new-api/blob/main/model/redemption.go) cannot do shared/custom keys (UUID keys, CAS enabled→used). Implement in **opcpay-sidecar**; wallet credit still uses existing [`creditNewApiDeep`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/newapi.js).

## Product rules (locked)

- **Key**: admin-chosen string (e.g. `feiyu666`), normalize case-insensitive (`trim` + upper) for lookup and idempotency.
- **Once per account**: reject if `creditedKeys["promo:<CODE>:<userId>"]` already set (same pattern as welcome).
- **Max uses**: create field = total successful redemptions allowed (your「發 100」→ `max_uses: 100`). Stop when `used_count >= max_uses`.
- **No clawback** on revoke; revoke only blocks new redeems.
- **Existing New API hex codes** keep working: console tries shared promo first; if unknown, fall through to `POST /api/user/topup`.

```mermaid
sequenceDiagram
  participant User
  participant Console
  participant Sidecar
  participant NewAPI
  User->>Console: redeem feiyu666
  Console->>Sidecar: POST /api/pay/redeem
  alt shared promo
    Sidecar->>Sidecar: once-per-user + max_uses
    Sidecar->>NewAPI: creditNewApiDeep
    Sidecar-->>Console: ok + deep
  else unknown key
    Sidecar-->>Console: not_promo
    Console->>NewAPI: POST /api/user/topup
  end
```

## Implementation

### 1. Sidecar store + grant

New module under [`internal/opcpay-sidecar/lib/`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/) (e.g. `promo.js`), JSON on VPS next to credits (same durability pattern as welcome/`creditedKeys`):

- Promo row: `{ code, deep, max_uses, used_count, name, note, status: active|revoked, created_at }`
- Redeem: atomic check → `creditNewApiDeep(uid, deep, "promo:<CODE>")` → bump `used_count` + set `creditedKeys["promo:<CODE>:<uid>"]` + order row (`method: redeem`)
- Errors: `already_redeemed`, `exhausted`, `revoked`, `invalid_code`

### 2. API ([`server.js`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js))

- `POST /api/pay/redeem` — session user; shared-promo grant (primary path for console)
- Admin (existing pay admin gate):
  - `GET/POST /api/pay/admin/promos` — list / create `{ code, deep, max_uses, name, note }`
  - `POST /api/pay/admin/promos/:code/revoke`
- Leave New API `/admin/redemptions` mint as **「隨機一次性碼」** unchanged

### 3. Admin UI

[`admin.html`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/admin.html) + [`admin.js`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/admin.js) (mirror both trees):

- New block **共用兌換碼**: 碼字串 / 面額 Deep / 總次數(max_uses) / 名稱 / 備註 → 建立
- List: code, deep, used/max, status, revoke
- Keep current New API table as secondary「隨機一次性」

### 4. Console redeem

[`console-app.js`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/console-app.js) + [`console-api.js`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/console-api.js):

1. `POST /api/pay/redeem` with session
2. On `not_promo` / miss → existing `redeemTopupCode` → New API topup
3. Clear errors:「此兌換碼已使用過」「兌換碼已兌完」

### 5. Ship / verify

- Rebuild sidecar on VPS; FE into **mounted** stamp + `caddy reload` only (same FE race rule as API-107)
- Smoke: create `feiyu666` max 100 / 5 Deep → user A ok → user A again `already_redeemed` → user B ok; screenshot Admin list + Credits redeem
- Ship note + prefs line: shared promo = once per account per code string
- Out of scope: backfill old New API batches as shared; clawback; invite/welcome changes

## Key files

- [`internal/opcpay-sidecar/lib/newapi.js`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/newapi.js) — `creditNewApiDeep`
- [`internal/opcpay-sidecar/lib/welcome.js`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/welcome.js) — idempotency pattern to copy
- [`internal/opcpay-sidecar/server.js`](file:///cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js) — routes
- Admin + console volt twins under `frontend-template` and `cachedeep-web`

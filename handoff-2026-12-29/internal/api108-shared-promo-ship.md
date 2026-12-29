---
cursor:
  subagentId: "bc-513f802d-6c7d-5b40-a7bd-2427cf8eb1ef"
---

# Ship: API-108 — Shared promo code (once per account)

Updated: 2026-11-18 (UTC) · **COMPLETE** (P0 flash fix shipped)

## Goal

Sidecar-owned shared promos (custom string e.g. `feiyu666`): up to N total redemptions, each CacheDeep account once, credited via `creditNewApiDeep`. Keep New API one-shot hex codes as console fallback.

## Follow-up fix (Kyle: Console redeem「運行不了」)

### Cause (round 1)

1. **`FEIYU666` was revoked** in Admin — console returned `revoked`, but feedback was easy to miss.
2. **False「請先登入」mapping** — pay-cookie `login_required` labeled as console logout.
3. **Silent `catch`** around `ensurePaySession` fell through to New API for shared codes.
4. No **retry** when pay cookie raced after `POST /session`.

### Cause (P0 — brief flash then silence, any shared code)

**`#stubMsg` sits above the tab nav**, not next to Credits「兌換碼」. While scrolled to the redeem form, success/error text was off-screen (brief top flicker / nothing visible). API `/api/pay/session` + `/api/pay/redeem` were often fine.

### Fix

| Change | Detail |
|--------|--------|
| `console.html` | In-panel `#redeemStatus` under redeem form (`aria-live`) |
| `console-app.js` `flashRedeem` | Writes sticky status next to form (no auto-hide); pending → ok/err; scroll into view; still mirrors stub |
| Redeem submit | Disable button;「兌換處理中…」; pay-session retry; only `not_promo` → New API |
| `console-payments.js` | `promoRedeemErrorMessage` — pay miss ≠「請先登入」 |
| Ops codes | `CD108LIVE` (fresh P0 test, 5 Deep / max 50); `KYLE108`; `FEIYU666` re-activated |
| Ship | Mounted stamp + `?v=api108-p0` + **caddy reload only** |

### Network (logged-in UI smoke, `CD108LIVE`)

| Call | Status | Body (abbrev) |
|------|--------|----------------|
| `POST /api/pay/session` | 200 | `{"ok":true,"user_id":"cd_uid_41",...}` |
| `POST /api/pay/redeem` `{"code":"CD108LIVE"}` | 200 | `{"ok":true,"deep":5,"quota":250000,...}` |

UI timeline:「兌換處理中…」→ sticky「兌換成功 +5.00 Deep」(`#redeemStatus.is-ok`).

### Screenshot

`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api108-credits-redeem.png` — balance 5.00 Deep, in-panel success, order `CD108LIVE` 已入帳.

### Fresh code for Kyle

Use **`CD108LIVE`** (or create another in Admin「共用兌換碼」). `FEIYU666` / `KYLE108` may already be redeemed on his account (`already_redeemed`) or previously revoked.

## Todos

| id | status |
|----|--------|
| promo-lib | done |
| promo-api | done |
| admin-ui | done |
| console-redeem | done |
| ship-smoke | done |

## Shipped

### Sidecar (`internal/opcpay-sidecar`)

| Piece | Detail |
|-------|--------|
| `lib/promo.js` | `promos.json` store; normalize trim+upper; `grantPromoRedeem` → `creditNewApiDeep` then `creditedKeys["promo:<CODE>:<uid>"]` + `used_count` + redeem order |
| Errors | `not_promo`, `already_redeemed`, `exhausted`, `revoked`, `invalid_code` |
| `POST /api/pay/redeem` | Session user; shared-promo grant |
| `GET/POST /api/pay/admin/promos` | List / create `{code,deep,max_uses,name,note}` |
| `POST /api/pay/admin/promos/:code/revoke` | Blocks new redeems only |
| New API `/admin/redemptions` | Unchanged「隨機一次性碼」 |

### Admin + Console FE

| Piece | Detail |
|-------|--------|
| Admin | 「共用兌換碼」 form + list (code / deep / used/max / status / revoke); New API one-shot secondary |
| Console | `redeemSharedPromo` first → on `not_promo` → `redeemTopupCode` (New API topup) |
| Copy | 「此兌換碼已使用過」「兌換碼已兌完」 |
| Trees | Mirrored `frontend-template` + `cachedeep-web` volt (+ out admin/console HTML) |

### Deploy

| Item | Value |
|------|-------|
| Sidecar | Rebuilt `cachedeep-opcpay` on VPS (healthy) |
| FE | Synced into **mounted** stamp `frontend-next-20261118-052440-api104scrub3` (volt + admin/console HTML) |
| Caddy | **`caddy reload` only** (no empty stamp / no force-recreate) |
| Prefs | Shared promo = once per account per code string |

## Smoke (`feiyu666` · 5 Deep · max 100)

| Check | Result |
|-------|--------|
| Admin create | `FEIYU666` active |
| User A (id 33 `p8a150324`) first redeem | `ok`, +250000 quota (= 5 Deep) |
| User A again (`FeiYu666`) | `already_redeemed` |
| User B (id 34 `p8b150324`) | `ok`, +250000 quota |
| Unknown code | `not_promo` |
| `used_count` | **2**/100 |

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/admin/api108-shared-promo-list.png` — Admin 共用兌換碼 list shows `FEIYU666` 5.00 Deep **2/100** active
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/api108-credits-redeem.png` — Credits redeem + order `FEIYU666` 5.00 Deep 已入帳; balance 5.00 Deep

## Out of scope (held)

- Backfill old New API redemption batches as shared
- Clawback on revoke
- Invite / welcome grant changes

## Paths

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/promo.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/README.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/admin.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/admin.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-payments.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-api.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/{admin,console-api,console-app,console-payments}.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api108-shared-promo-ship.md`

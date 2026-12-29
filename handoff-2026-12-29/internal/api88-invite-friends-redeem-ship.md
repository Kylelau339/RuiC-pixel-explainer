---
cursor:
  subagentId: "bc-91f56b63-0524-526d-8122-c55051f8f0c3"
---

# API-88 — 好友狀態 + 頂欄帳號 + 兌換碼訂單

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Todos

| id | status |
|----|--------|
| invitees-list | completed |
| topbar-username | completed |
| redeem-orders | completed |
| deploy-shots | completed |

## Cause

`mapSelfToConsoleUser` stubbed `invitees: []`. Stock New API has no user-scoped invitee list. Redeem success only wrote `redeemHistory` (never rendered); 訂單紀錄 reads `orders` only.

## Fix

### Sidecar (`internal/opcpay-sidecar`)

| Route | Role |
|-------|------|
| `GET /api/pay/invitees` | Session → users with `inviter_id` = self via `CD_NEWAPI_ADMIN_TOKEN`; masked email; top-up USD + grant status |
| `GET /api/pay/orders` | Session finance rows (OPCPay / Stripe / redeem) |
| `POST /api/pay/redeem-record` | Persist successful 兌換碼 into `orders.json` (idempotent per user+code) |

Helpers: `listUsersByInviterId`, `maskEmail`, `cumulativeTopupUsd`, `grantForInvitee`, `recordRedeemOrder`, `toConsoleOrder`.

Grant threshold unchanged: ≥ **50 Deep** ($5 ledger).

### Frontend (`internal/frontend-template` → `cachedeep-web`)

- `mergeInviteesFromSidecar` on `refreshFromApi`
- Topbar persistent `帳號 {username}` + 登出 (`#consoleUserBar`)
- Redeem success → local `orders` + `POST /redeem-record`; status **已入帳**; merge sidecar `/orders` on refresh
- Cache-bust `?v=api88-01`

## Live

| Item | Value |
|------|-------|
| FE stamp | **`frontend-next-20261117-081738-api88`** → `/opt/cachedeep/frontend-live` |
| Sidecar | `cachedeep-opcpay` rebuilt (invitees + redeem-record + orders) |
| Cache-bust | `console-app.js` / `console-api.js` / `console-payments.js` / `console.css` `?v=api88-01` |

## Smoke

| Check | Result |
|-------|--------|
| `GET /invitees` (session uid 10) | 1 invitee `ta***@gmail.com`, registered, firstTopup 0 |
| `GET /invitees` (uid 3) | `[]` |
| Unauth invitees | 401 |
| Redeem record + orders | `WELCOME15` · 兌換碼 · 15 Deep · 已入帳 |
| Console probe | username `kylelau340`; 好友狀態 row present |

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/invite-friends-list-topbar-user.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/invite-friends-list-topbar-user-closeup.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/invite-friends-list-overview.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/invite-friends-list-closeup.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/invite-friends-list-credits-orders.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/invite-friends-list-redeem-order.png`

## Docs touched

- `docs/free-card-billing.md` — invitees route
- `internal/opcpay-sidecar/README.md` — invitees / orders / redeem-record

## PR

No CacheDeep GitHub app repo in this Project; delivery is store mirror + VPS cutover (same as prior FE/sidecar ships).

No secrets in chat. Temporary screenshot access_token for uid 10 cleared after shots.

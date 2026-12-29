---
cursor:
  subagentId: "bc-292fe3f5-b0a9-561f-b5c5-8934601314c7"
---

# Free-card billing ship

## Done

| Piece | Location |
|-------|----------|
| Entitlement store | `internal/opcpay-sidecar/lib/free-cards.js` + `data/free-cards.json` |
| Invite program config | `lib/invite-program.js` + `/opt/cachedeep/config/invite-program.json` |
| New API admin client | `lib/newapi.js` (wallet credit, inviter lookup, logs, hitQuota) |
| Post-credit job | `lib/free-card-billing.js` (~2 min timer) |
| settlePaid | New API wallet + grant on first cumulative ≥50 Deep |
| APIs | `GET/POST /api/pay/free-cards*`, `GET/PUT /api/pay/invite-program` |
| Console | `console-api.js` / `console-app.js` / `console-payments.js` — fetch/activate server cards; keep freeCards on refresh; 免計 when promo **or** active card |
| Docs | `docs/free-card-billing.md`; `docs/customer-dashboard-plan.md` Backend wiring; `preferences.md` |

## Deploy

- VPS sidecar rebuilt: `cachedeep-opcpay` healthy; billing timer running
- Frontend synced to `/opt/cachedeep/frontend` (`console-app.js?v=free-card-01`)
- Smoke: `GET /api/pay/health` → `free_cards.billing_running: true`; `GET /api/pay/invite-program` OK; unauth free-cards → 401
- In-container grant→activate→hitQuota math verified; smoke card cleaned

## Blocker

**`CD_NEWAPI_ADMIN_TOKEN` unset** (`admin_token_present: false`). Create `/opt/cachedeep/secrets/newapi-admin.env` with:

```bash
CD_NEWAPI_ADMIN_TOKEN=<New API root/admin access token>
CD_NEWAPI_ADMIN_USER_ID=<operator numeric id>
```

Then `docker compose up -d` in `/opt/cachedeep/opcpay-sidecar`.

Without it:

- Entitlement grant/activate APIs still work **only if** inviter is resolved — inviter lookup + New API wallet credit + post-credit rebate **need** the token
- Root user currently has empty `access_token` in DB (post-wipe); Kyle must mint one in New API admin

## How to test activate + rebate

1. Invitee registers with inviter `aff_code` (New API `inviter_id` set).
2. Invitee OPCPay top-up until cumulative ≥ 50 Deep → inviter sees card via console Invite / `GET /api/pay/free-cards`.
3. Inviter clicks **啟用 3 日** → `POST .../activate` → `active` + `endsAt`.
4. With admin token: call API with cache hits during window → within ~2–5 min job rebates hit quota (idempotent per log id).
5. After window → status `used`.

Launch promo (`promo.cacheHitFree` / global CacheRatio) remains separate and untouched.

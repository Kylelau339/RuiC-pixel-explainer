# 命中換存卡 billing (invite free card)

Server entitlements + time-boxed **post-credit** of cache-hit costs. Separate from the launch promo「命中完全不計費」(`promo.cacheHitFree` → global `CacheRatio`).

## Product rules

| Rule | Detail |
|------|--------|
| Who gets the card | **Inviter**, when invitee registered with their `aff_code` and first cumulative top-up ≥ **50 Deep** ($5 USD ledger) |
| Admin type | `cache_hit_free_3d` (default) or `rebate_5`; history frozen on grant |
| Lifecycle | `held` → activate within ~180d → `active` 3 consecutive days → `used`; past `claimBy` → `expired` |
| While active | Cache-hit **input** rebated to $0; miss + output still charged |

## Architecture

1. **Entitlements** — sidecar `lib/free-cards.js` → `data/free-cards.json`
2. **Grant** — `settlePaid` after OPCPay `PAID`: credit sidecar ledger + New API wallet; if cumulative Deep crosses 50 and `inviter_id` resolves, grant once (`invite-card:<inviteeId>`)
3. **Activate** — `POST /api/pay/free-cards/:id/activate` (session)
4. **Post-credit job** — `lib/free-card-billing.js` every ~2 min: for each active window, read New API consume logs, rebate `cache_tokens × cache_ratio × model_ratio × group_ratio` quota idempotently per log id

Does **not** flip global `CacheRatio`.

## APIs

| Method | Path | Auth |
|--------|------|------|
| GET | `/api/pay/free-cards` | Pay session |
| POST | `/api/pay/free-cards/:id/activate` | Pay session |
| GET | `/api/pay/invitees` | Pay session → referred users by `inviter_id` (admin token; masked email) |
| GET | `/api/pay/invite-program` | Public |
| PUT | `/api/pay/invite-program` | Site admin token |
| GET | `/api/pay/health` | Includes `free_cards.admin_token_present` |

Config: `/opt/cachedeep/config/invite-program.json` (store mirror `internal/config/invite-program.json`).

## Secrets

`/opt/cachedeep/secrets/newapi-admin.env`:

```bash
CD_NEWAPI_ADMIN_TOKEN=…   # New API root/admin access token
CD_NEWAPI_ADMIN_USER_ID=3 # operator user id (New-Api-User header)
```

Without the token: grant/activate still work (JSON store); New API wallet credit + post-credit rebate are skipped (health shows `admin_token_present: false`).

## Console

- Fetches cards from sidecar; activate via POST
- Refresh no longer wipes `freeCards`
- Usage「免計」chip when **site promo** OR **active free card**

## How to test

1. Invitee signs up with inviter `aff_code`; inviter has `inviter_id` on invitee in New API.
2. Invitee OPCPay top-up so cumulative ≥ 50 Deep → inviter `GET /api/pay/free-cards` shows a `held` card.
3. Inviter activates → status `active`, `endsAt` +3d.
4. With admin token set: use API during window with cache hits → billing job rebates hit quota within ~2–5 min.
5. After `endsAt` → status `used`.

Smoke without payment: `curl -s https://cachedeep.com/api/pay/health` and `GET /api/pay/invite-program`.

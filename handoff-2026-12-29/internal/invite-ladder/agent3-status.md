# Agent3 status (API-202)

**Agent:** bc-32596625-2f11-57f5-9930-7a444054186c  
**Updated:** 2026-11-28 13:40 Asia/Taipei  
**Gate:** UNBLOCKED (`contracts_frozen: true`)  
**Status:** **DONE** (overlay ready; no VPS deploy)

## Delivered (store overlay)

| Surface | Path |
|---------|------|
| High-entropy codes + aff alias map | `internal/opcpay-sidecar/lib/invite-ladder.js` + store |
| `GET /api/pay/invite/summary` | server — only `ok` + `success_count` / `next_tier_remaining` / `invite_link` / `sync_state` |
| `POST /api/pay/invite/bind` | rate limit, enum cooldown, captcha-if-present, risk, D1 window |
| Tier progress read | `tier_progress` / `nextTierRemaining` |
| Risk Phase 1 | `lib/invite-risk.js` — self-uid, canonical email, IP/device bursts, pay fingerprint, budget fuse |
| Program flags | `hitCardEnabled=false` locked; ladder fields on `invite-program` |
| Hit-card no-op | `grantOnFirstTopup` → `INVITE_HIT_CARD_DISABLED` |
| Shared JSON store | `lib/invite-ladder-store.js` (shim `invite-ladder-data.js` for Agent2) |

## Smoke

```text
node scripts/smoke-invite-ladder-agent3.mjs
```

Pass: self-invite, FEIYU≠relation, bind window, pollution body, summary 4 fields, hit-card off, budget fuse.

## Out of scope (honored)

- settlePaid qualify/ledger posting → Agent2  
- Console Invite UI → Agent4  
- Release/deploy → Agent5  

## PR

No CacheDeep GitHub remote in this environment (store overlay only; same pattern as prior API ships).

## Ship note

`internal/api202-invite-risk-ship.md`

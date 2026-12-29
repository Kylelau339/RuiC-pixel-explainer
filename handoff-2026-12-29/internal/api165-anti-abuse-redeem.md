---
cursor:
  subagentId: "bc-ce56c536-6069-54e3-a168-3ff3f5a7d88b"
---

# API-165 — Anti-abuse redeem / invite / welcome

Updated: 2026-11-27 Asia/Taipei · VPS `root@83.229.125.201`

User-facing: [`docs/anti-abuse-redeem.md`](../docs/anti-abuse-redeem.md), [`docs/free-redeem-audit.md`](../docs/free-redeem-audit.md)  
Prior diagnose (do not overwrite): [`internal/api162-free-redeem-audit.md`](./api162-free-redeem-audit.md)

## Kyle orders

1. Treat `FEIYU666` / `KYLE108` / `CD108LIVE` as **leak** (never customer-distributed).
2. **Do not revoke** those codes.
3. Hunt leak vector + harden listing/exposure.

## Leak hunt

| Check | Result |
|-------|--------|
| Live `/admin/` HTML | **Hit** — placeholder `feiyu666` in create form (no login required to download HTML) |
| Live `/admin.html` | No smoke string (Next `/admin/` was the live path) |
| Live console placeholder | `LAUNCH1 / CACHEDEEP5 / WELCOME` (fake; scrubbed) |
| `GET /api/pay/admin/promos` (public) | 401 `missing_session` — list API not the leak |
| Store docs / internal / media via `cachedeep.com/...` | SPA homepage fallback — not raw content |
| GitHub code search | 0 hits |
| GTM / public JS bundles | No smoke trio strings |
| API-108 screenshots in store `media/` | Contain `FEIYU666` / order id `CD108LIVE` — ops artifact, not public URL (404 on site) |
| uid 77 redeem cadence | 20:52:33 / 20:53:24 / 20:53:36 Asia/Taipei — list-driven |

### Redeemers (ids only; no emails)

| Code | Distinct uids (at ship) |
|------|-------------------------|
| FEIYU666 | 33, 34, 37, 38, 3, 72, 77, 10 |
| KYLE108 | 3, 40, 77 |
| CD108LIVE | 41, 77 |

## Code audit (grant paths)

| Path | Multi-redeem same code? | Notes |
|------|-------------------------|--------|
| `grantPromoRedeem` | No (once per code/user) | **Race** fixed: sync claim before await |
| Welcome / FEIYU6767 | Same `welcome:<uid>` | Invite replaces amount; no double welcome |
| first_topup / invitee | Paid rails only | Not triggered for uid 77 |
| Admin credit | Unbounded by design | Residual |
| Shared stacking | By design | Lifetime cap **not** shipped (needs Kyle product decision) |

## Shipped

### VPS

- Backup: `/opt/cachedeep/backups/api165-20261127-131346/` (`promos.json`, `credits.json`, pre `promo.js`/`server.js`, FE HTML copies)
- FE scrub on `frontend-live` admin/console HTML (+ Next text payloads)
- Sidecar rebuild: hardened `lib/promo.js` + redeem response trim on `server.js`
- Codes status after ship: all three smoke + `ADSXDWA` still **active**
- Health: `cachedeep-opcpay` up; unauth `/admin/promos` → 401

### Store mirrors

- `internal/opcpay-sidecar/lib/promo.js` — claim/release + lean errors
- `internal/opcpay-sidecar/server.js` — synced from healthy VPS (avoid stale API-164 `auth-rate-limit` import that briefly crashed a bad overwrite)
- FE placeholders in `frontend-template` + `cachedeep-web` public/out/generated

### Incident note

Brief outage: scp’d store `server.js` that imported missing `auth-rate-limit.js` → container restart loop. Restored from backup `server.js.pre`, re-applied redeem response patch only, rebuilt. Recovered within minutes.

## Residual

- Smoke codes still redeemable by anyone who knows them.
- No lifetime shared-promo cap.
- Admin SPA HTML still public (scrub placeholders only).
- Welcome/first-topup still pre-await credit pattern (promo-only race fix).
- Screenshot artifacts in store still name smoke codes (ops hygiene).

## Files

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/anti-abuse-redeem.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/free-redeem-audit.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/api165-anti-abuse-redeem.md`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/promo.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js`

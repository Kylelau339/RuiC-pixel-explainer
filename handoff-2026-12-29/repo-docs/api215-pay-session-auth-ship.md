---
cursor:
  subagentId: "bc-4662ed68-64dc-5717-b635-7bce96971f93"
---

# Ship: API-215 — P0 #1+#2 pay session auth + ledger key lock

**When:** 2026-11-28 21:32 Asia/Taipei  
**Scope:** Only security checklist P0 #1 and #2. Did not touch slide-captcha / P0 #5.

## Live

| Item | Value |
|------|-------|
| Host | `root@83.229.125.201` |
| Sidecar | `/opt/cachedeep/opcpay-sidecar` → rebuild + recreate `cachedeep-opcpay` |
| Overlay | `lib/session.js`, `server.js` (session handler), FE `volt/console-payments.js` + `console-app.js?v=api215` |
| Backup | `/opt/cachedeep/backups/api215-20261128T132731Z/` |
| Marker | `/opt/cachedeep/config/API215-PAY-SESSION-AUTH.txt` |
| Health | `cachedeep-opcpay` **healthy** after sibling slide-captcha recovery |

## Fixes

### #1 Pay session arbitrary user
- `POST /api/pay/session` requires New API Bearer + `New-Api-User`, verified via `/api/user/self`.
- Ledger bind always `cd_uid_<auth.id>`.
- Client `user_id` mismatch → **403** `user_mismatch` (no silent body takeover).
- Console `ensurePaySession` now sends Bearer from `ensureAccessToken` / `loadApiSession`.

### #2 Ledger key collision
- Removed username→`cd_<username>` minting (`userIdFromUsername` → always `null`).
- Canonical key remains `cd_uid_<N>` via `payUserIdForApiId` (all 116 live credits already on `cd_uid_*` — zero remap).
- Username alone cannot open a session; username hint must match authenticated self.

## Verification (checklist)

| Step | Result |
|------|--------|
| `POST /session {"user_id":10}` no auth | **401** `unauthorized` |
| `POST /session {"username":"uid_4"}` no auth | **401** (no `cd_uid_4` cookie) |
| Bearer auth=uid 3 + `{"user_id":10}` | **403** `user_mismatch` |
| Bearer auth=uid 3 + `{"user_id":3}` | **200** `user_id=cd_uid_3` |
| Bearer auth=uid 3 + `{"username":"uid_4"}` | **403** `user_mismatch` |
| Unit smoke `scripts/smoke-pay-session-auth.mjs` | **SMOKE_OK** |
| Live balances `cd_uid_3` / `cd_uid_4` / `cd_uid_10` | unchanged |

Probes run against `http://127.0.0.1:8790` on VPS (Cloudflare 1010 blocks non-browser UA on public edge; browser-UA CF path also returned 401 for noauth).

## Store / git

- Mirror: `internal/opcpay-sidecar/lib/session.js` (+ session handler in `server.js`; left alone after DONE_SERVER_JS serialize)
- FE: `internal/cachedeep-web/public/volt/console-payments.js` (+ `console-app.js` cache-bust `api215`)
- Checklist: `docs/security/fix-checklist.md` (#1/#2 marked LIVE)
- Branch: `cursor/pay-session-ledger-p0-1f93`

## Soft rollback

Restore `/opt/cachedeep/backups/api215-20261128T132731Z/{session.js,server.js,console-payments.js,console-app.js}` and rebuild sidecar; revert console `?v=api215` if needed.

# User wipe + root re-setup

Updated: 2026-11-15 (Asia/Hong_Kong)

## What was wiped

One-time clear of New API customer accounts on VPS `83.229.125.201`:

| Cleared | Kept |
|---------|------|
| `users`, `tokens`, sessions, 2FA/passkeys, logs, quota_data, top_ups, redemptions, checkins | `options` (email/Resend/system), channels/models if any |

- Backup: `/opt/cachedeep/backups/one-api.db.pre-wipe-20261115-131147` (+ wal/shm siblings if present).
- Console browser store no longer seeds a local user registry; auth/keys/balance come from New API only.

## Root wizard — Kyle action

`GET /api/status` still reports **`setup: false`**. There was **no root admin** before the wipe (smoke users only), so the wipe did **not** remove a configured root password — but Kyle still must complete the New API setup wizard:

1. Open https://api.cachedeep.com
2. Run the root setup wizard (admin username + password; New API uses a `confirmPassword` field).
3. Do **not** store the password in the Project store or chat.
4. After setup: configure channels / model ratios / optional admin token for promo `CacheRatio` sync (`CD_NEWAPI_ADMIN_TOKEN`).

Until root setup finishes: customer register/login still works when `RegisterEnabled` is true; admin option UI and channel ops stay blocked.

## Turnstile (done)

- Widget `0x4AAAAAAGBxLHsjdGZxpRTP` domains include `cachedeep.com`, `www.cachedeep.com`, `api.cachedeep.com`.
- Secret on VPS `/opt/cachedeep/secrets/turnstile.env` (chmod 600); New API `TurnstileCheckEnabled=true`.
- Console sitekey matches the live widget.

## Related

- Live ops: [`vps-live.md`](./vps-live.md)
- Announce / hit-free promo: [`announce-promo.md`](./announce-promo.md)

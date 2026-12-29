---
cursor:
  subagentId: "bc-372c3f71-0c71-5a01-b4c9-3ea2bfc91688"
---

# User wipe retry ship — signup clear for Kyle email

Updated: 2026-11-16 (UTC)

## Goal

Clear New API customer accounts on CacheDeep VPS `83.229.125.201` so Kyle can re-register with `minecarftbasketball@gmail.com` after error: **Username already exists or has been deleted**.

## Done

1. **Backup** — `/opt/cachedeep/backups/one-api.db.pre-user-wipe-20261116-090209` (+ wal/shm siblings). Also `free-cards.json.pre-user-wipe-*` and `invite-program.json.pre-user-wipe-*`.
2. **Wipe (non-root only)** — Hard-deleted users `4–9` (launch-invitee + smoke*). Cleared related `tokens`, `user_sessions`, `user_access_tokens`, 2FA/passkey/oauth rows, `logs`/`quota_data`/`top_ups`/`checkins`/`redemptions`/`auth_flows` for those ids. Soft-deleted rows: none found.
3. **Invite/aff residue** — Sidecar `free-cards.json` cards/grants cleared (smoke invitee id 4). **`invite-program.json` config left intact**.
4. **OTP** — No Redis; verification/OTP cooldown in-process. Restarted `new-api` + `cachedeep-opcpay` to drop memory state.
5. **Preserved** — Root admin `kylelau339` (id 3, role 100); `channels` (1); `options` (37) including ratios / Resend / register flags; secrets dir; free-card program config.
6. **Confirm** — `email_hits=0` for `minecarftbasketball@gmail.com`; no soft-deletes; `non_root=0`; username `minecarftbasketball` free. Public `GET https://api.cachedeep.com/api/status`: `setup=true`, `register_enabled=true`, `password_register_enabled=true`, `email_verification=true`.

## Kyle action

Re-signup at the CacheDeep console with email **`minecarftbasketball@gmail.com`**.

- Pick a **username other than `kylelau339`** (that name is the preserved root admin and will still trip “already exists”).
- Local-part `minecarftbasketball` is free as a username if desired.

## No PR

VPS + Project store only.

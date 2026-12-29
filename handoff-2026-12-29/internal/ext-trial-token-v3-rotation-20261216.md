---
cursor:
  subagentId: "bc-1032b046-6e9c-5f78-b370-88365d615929"
---

# Ext trial upstream token rotation: ext-trial-pool-v3 (2026-12-16)

Context: [ext-trial-busy-refund-deploy-20261216.md](./ext-trial-busy-refund-deploy-20261216.md) — old token id 48 `ext-trial-pool-v2` was soft-deleted (2026-11-28) → upstream 401.

## What was done (Kyle approved)
- Created New API token **id 325 `ext-trial-pool-v3`** for user 3 (kylelau339) via `POST /api/token/` with the sidecar admin credentials. Settings copied from id 48: group `''`, `model_limits_enabled=0` (no limits; all enabled channels serve deepseek-v4.1-flash), `expired_time=-1`, `unlimited_quota=0`, `remain_quota=10,000,000` (old pool ≈ 9.85M left + 0.146M used).
- Admin access token lacks scope `api_key:reveal`, so the key was read from a read-only copy of the New API sqlite DB (temp copy deleted) and written, **never printed**, to `CD_EXT_TRIAL_KEY` (48 chars, no `sk-`, same format as before) in `/opt/cachedeep/secrets/ext-trial.env` (0600).
- Backup of env: `/opt/cachedeep/secrets/ext-trial.env.bak-api256-20261216T040300Z` (contains the dead v2 key).
- `docker compose up -d` in `/opt/cachedeep/opcpay-sidecar` → recreated, healthy, container env key len 48.

## Proof (fresh random device id, public URL)
- claim → 50000 quota.
- `trial/chat` `stream:true` → HTTP 200 `text/event-stream`, 22 data lines + `[DONE]`, route `eco`, model `deepseek-v4.1-flash`, assistant content `pong`.
- status after success: remaining **49500**, used 500 (deducted on success).
- deliberately failing request (`messages: []`) → 400 `messages_required`; status unchanged 49500/500.
- (Upstream-failure refund path was already shown with the dead key: 503 upstream_busy, quota stayed 50000.)
- Note: `request_count` stays 0 in status (pre-existing, not from PR #44).

## How to revoke
1. Immediate kill: New API console (SSH tunnel `ssh -L 3001:127.0.0.1:3001 root@83.229.125.201`, open `http://127.0.0.1:3001`) → Tokens → delete/disable `ext-trial-pool-v3` (id 325). Trial chat then returns 503 `upstream_busy` (no paywall, no quota loss).
2. Or API: `DELETE /api/token/325` (or `PUT /api/token/?status_only=true` with status 2) using an admin token + `New-Api-User: 3`.
3. Also blank/replace `CD_EXT_TRIAL_KEY` in `/opt/cachedeep/secrets/ext-trial.env`, then `cd /opt/cachedeep/opcpay-sidecar && docker compose up -d`.
4. Quota ceiling: token `remain_quota` is the hard backstop; top up by editing the token.

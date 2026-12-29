---
cursor:
  subagentId: "bc-9ccd5e4f-76d5-5aa1-a4ba-0d63a0fdf0d1"
---

# Prelaunch deploy of ceb37b2

Deployed PR #53 head `ceb37b2` to VPS `83.229.125.201` on 2026-12-28. Live checks passed. The restacked lower PRs were not redeployed: their file trees match the pre-restack heads, and the live service files match `ceb37b2`.

## What is live

- Sidecar, routing proxy, and admin console are running the images built from `ceb37b2`. Live `server.js` hashes match that commit.
- Kimi clones `cd-kimi-1` through `cd-kimi-6` are enabled. `/v1/models` returns `deepseek-v4.1-flash` and `kimi-k3.2-flash`.
- Passes are on: `GET /api/pay/pass/status` reports `enabled: true` and `configured: true`. An unauthenticated purchase returns 401 `login_required`. No customer was charged.
- Console writes are on. OpenDesign quota reads stay off (`CD_OD_QUOTA=0`).
- `admin.cachedeep.com` serves the console over HTTPS through Cloudflare. `cachedeep.com/admin` returns 404. The Caddy admin unix socket, the firewall, and the `/console.html` redirect are still in place.
- The first owner login was created. The one-time password and TOTP secret are only in `/root/cachedeep-admin-owner-setup.txt` on the VPS (mode 600).
- Self-heal and the reaper are running again.

## Checks

After the sidecar, the proxy, the frontend, the Caddy cutover, and the pass enablement:

- DeepSeek completion: HTTP 200, model `deepseek-v4.1-flash`, reply `pong`.
- Kimi completion: HTTP 200, model `kimi-k3.2-flash`, reply `pong`.
- Payment product read: HTTP 200.
- Customer login endpoint answers. A wrong password is rejected. A real customer password was not available, so a successful customer session was not opened.
- Pass status is enabled. The purchase path without a session does not create a charge.
- Console read-only check before writes: channels 1 and 2 Go Plus, channels 4, 5, and 6 Go, 7-day budget 85. Published plans map to `A 性价比 - 日卡` at 9.90 and `B 开发者高速 - 日卡` at 19.90.

## Backup and rollback

- Backup: `/opt/cachedeep/backups/before-admin-console-20261228T153414` (services, config, sidecar data, frontend, database integrity ok).
- Tagged images: `cachedeep-opcpay:before-admin-console`, `cachedeep-routing:before-admin-console`.
- Kimi enablement also wrote `/opt/cachedeep/backups/one-api-before-kimi-20261228T153635Z.db`.

## Merge status

- #49, #48, #51, and #52 are on main. Their restacked trees matched the heads that were checked before merge.
- #53 was restacked onto main as `96a829f`. The tree is `699baf7b42910d287dca91ad44110c9de20e0646`, the same tree as live `ceb37b2`. Checks on that head succeeded, and #53 was merged. Main is `d3a899d`, and its tree matches live.
- No redeploy was needed, because the merged tree matches the live release.
- #46 stays open.
- Rechecked at 00:15 HKT on 2026-12-29. Main is still `d3a899d`, tree `699baf7b42910d287dca91ad44110c9de20e0646`, identical to live `ceb37b2`. Live sidecar, routing proxy, and console `server.js` hashes still match that tree. B1, B2, and the pass hold fixes are present on main.
- GitHub records #53 as merged at 2026-12-28 16:15:15 UTC by `Kylelau339`, merge commit `d3a899d`. GitHub records #47 as merged two seconds later, at 16:15:17 UTC, also by `Kylelau339`. The #47 record names merge commit `7347b61`, which is the earlier #53 merge commit already contained in main. #47's own tree `ad4fbe5` is not main's tree. No separate #47 merge commit was added after `d3a899d`.

## Notes

- The console uses the existing root New API admin token rather than a newly minted dedicated token.
- The pass key was installed from the uploaded OPCPay key after a read-only product query confirmed the two day-card SKUs. The key value is not recorded here.

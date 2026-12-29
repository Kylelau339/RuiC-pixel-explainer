---
cursor:
  subagentId: "bc-eed714f8-53a6-5777-9008-4f5cd33ef619"
---

# Pre-launch host hardening

Applied on the live VPS on 2026-12-28 between 20:54 and 21:14 HKT. No service code was edited, no release was deployed, and no container was restarted. This report was updated at 21:15 HKT after SSH password login was turned off, and again to record the existing `admin.cachedeep.com` DNS record.

**Verification.** After all changes, a non-streaming completion through `https://api.cachedeep.com/v1/chat/completions` returned 200 in 1.0 s, and a streaming one returned 200 with 19 chunks and `[DONE]`. `cachedeep.com` and `www.cachedeep.com` return 200. All four containers are up, the three with health checks are healthy, and no systemd unit has failed.

**Rollback.** Everything needed is in `/opt/cachedeep/backups/host-hardening-20261228/`. Run `ROLLBACK.sh <section>` there, where section is `firewall`, `fail2ban`, `ssh`, `keyonly`, `llmnr`, `frontend`, `perms`, `caddy`, `containers`, `backup`, `timers`, `logs`, `tokens`, or `all`.

## Needs Kyle

1. **User 77** is the approved pentest account and was left unchanged. Kyle should decide whether the test is over.
2. **Root token `sas` (213)** was left enabled because it looks like Kyle's own client key.
3. **New API 2FA** for root user 3 has to be enrolled by Kyle.

## Changes applied

| Item | Change | Rollback section |
|---|---|---|
| B3 fail2ban | Installed and enabled. SSH jail bans for 1 h after 5 failures in 10 min, doubling on repeat up to 1 week. Loopback and Docker ranges are ignored. 6 bans in the first minutes. | `fail2ban` |
| B3 firewall | Default-deny input filter in its own nftables table `inet cachedeep_fw`, loaded at boot by `cachedeep-firewall.service`. Allows TCP 22, 80, 443, UDP 443 for HTTP/3, ICMP, loopback, and Docker bridges. Docker rules are untouched. | `firewall` |
| B3 SSH | `/etc/ssh/sshd_config.d/00-cachedeep-hardening.conf` turns off X11 and agent forwarding and sets `LoginGraceTime 30`. After Kyle confirmed `sw-auto-deploy`, the same file also sets `PermitRootLogin prohibit-password`, `PasswordAuthentication no`, and `KbdInteractiveAuthentication no`. | `ssh`, `keyonly` |
| S1 | Everything under `/opt/cachedeep` owned by the orphan uid 1000 is now `root:root`, and group and other write bits are removed. This covers the service directories, compose files, Dockerfiles, the live frontend, and the old frontend copies. | `perms` |
| S2 | `new-api/data` is 2770 and the database files are 0660, group 8795. Sidecar data, `config`, `route-mix`, and `status-history` are 2750 with group 8795 and files at 0640. `free-api-usage` and `backups` are 0700, `new-api/logs` is 0750, and every file in `secrets` is 0600. | `perms` |
| S3 | Nightly backup at about 03:30 HKT to `/opt/cachedeep/backups/nightly`, keeping 14. | `backup` |
| S4 | Live pids limit of 512 on all containers and a 512 MB memory limit on Caddy. Compose files now carry these limits, log rotation, and pinned image digests. Old new-api logs are compressed. | `containers`, `backup` |
| S5 | Caddy admin API moved from `127.0.0.1:2019` to `unix//config/caddy-admin.sock` (mode 0600 inside the container). | `caddy` |
| S6 | LLMNR and mDNS disabled in `/etc/systemd/resolved.conf.d/cachedeep.conf`. | `llmnr` |
| S11 | Disabled root tokens 276 `api212-longstream` and 300 `api235b-smoke-1796287648`. | `tokens` |
| S14 | Removed 27 frontend leftovers and redirected `/console.html` to `/console/`. | `frontend`, `caddy` |

### Notes on the changes

- **SSH key-only.** Applied behind a 3-minute automatic rollback. A second SSH session authenticated with the agent key while the first session stayed open. `sshd -T` reports `permitrootlogin without-password`, which is the same setting as `prohibit-password`, and both password methods off. A password-only login is refused with `Permission denied (publickey)`. Rollback of just this step is `ROLLBACK.sh keyonly`, which restores the earlier hardening file and reloads sshd.
- **Firewall.** It was applied behind a 3-minute automatic rollback, which was cancelled after a fresh SSH login and the public site both worked. A test from a separate network namespace reached 22 and 443 and was dropped on 5355. Container egress still works. The stock `/etc/nftables.conf` was left alone because its `flush ruleset` would wipe Docker's rules.
- **S2.** The database is 0660 so the future admin console can write to it, matching `prepare-host.sh`. The sidecar rewrites its JSON files with umask 022, so new files come back as 0644. The 2750 directories still keep other users out.
- **S3.** `/opt/cachedeep/bin/nightly-backup.sh` takes an online SQLite copy of `one-api.db` (and `admin.db` once it exists), checks its integrity, and archives it with config, secrets, sidecar data, service code, the live frontend, Caddy certificates, and the host unit files. Each archive has a SHA-256 file. The first archive is 55 MB. A restore test extracted it and started a throwaway new-api on the restored database with no network, and `/api/status` answered successfully. The job refuses to run with less than 2 GB free.
- **S4.** Containers still run as root. Moving them to an unprivileged user needs image and ownership changes across all services. The compose edits take effect on the next `docker compose up`, which will recreate each container once. `/etc/docker/daemon.json` sets log rotation for future containers and applies after the next Docker daemon restart. new-api and Caddy are pinned to the digests already running.
- **S5.** `docker exec cachedeep-caddy caddy reload --config /etc/caddy/Caddyfile` still works. Rolling back to a Caddyfile without the `admin` line needs `--address unix//config/caddy-admin.sock`.
- **S14.** Removed 9 `*.bak-*` files, 14 `API*.txt` markers, the build helpers `volt/patch-in-place.mjs`, `volt/_api132-runtime-catalog.mjs`, and `volt/_api132-key-by-hant.json`, and the stale `console.html`. The list is in `frontend-removed.txt`. The redirect keeps the query string, so payment return links still work.

### Off-host backup options

Nothing was purchased. Each archive is about 55 MB, so 30 daily copies need about 1.7 GB.

- **Cloudflare R2**, as planned in `docs/deploy-handoff.md`. The free tier covers 10 GB. Encrypt with `age` or `restic` before upload, because the archive contains secrets.
- **Backblaze B2** or another S3-compatible store, with the same encryption.
- **Provider snapshots** from LucidaCloud, if the plan offers them. These are simpler but stay with the same provider.
- **Pull to Kyle's machine** with `rsync` over SSH. No cost, but it depends on that machine being on.

## S7 and admin DNS

- `cachedeep.com` and `www` are proxied by Cloudflare. `api.cachedeep.com` is DNS-only to `83.229.125.201`.
- **Recommendation:** keep `api` DNS-only. Proxying it risks Cloudflare 524 timeouts on long streams and changes the route for mainland users, and the saved preference is `api` grey. If DDoS protection becomes necessary, use a provider that supports long-lived streams, or test proxying on a separate hostname first. Restricting the origin to Cloudflare ranges is only possible after `api` is proxied.
- `admin.cachedeep.com` already exists as a proxied A record to `83.229.125.201`, comment `CacheDeep admin console`. It was created through Cloudflare during this hardening, not by Kyle. This follow-up did not change DNS. `api.cachedeep.com` was left unchanged and is still DNS-only. The live Caddyfile still has no `admin.cachedeep.com` host block, so the name does not serve the admin console until that block is added. A Full (strict) SSL mode fits a proxied admin UI.

## S11 and S12

- Tokens 276 and 300 were smoke-test tokens. Neither appears in any secret, config, script, sidecar data file, or container environment. 276 was last used on 2026-11-28 and 300 on 2026-12-22 for a manual model recheck. Both now get 401.
- `sas` (213, unlimited) was used on 2026-11-28 and again on 2026-12-28 14:18 HKT, both times with about 100k prompt tokens. That looks like a personal coding client, so I left it.
- `CacheDeep-Extension` (289), `ext-trial-pool-v3` (325), and `status-probe` (352) are in use and unchanged. `status-probe` is still an unlimited root token.
- Disabled admins 175 and 176 were left in place. They have no enabled tokens.
- **User 77** is `xmidusa` (`xmidusa@outlook.com`, display name `probe`), the formal pentest account Kyle approved on 2026-11-27. It has made 4,950 requests and used about 4.28 USD, with about 0.32 USD left. Funding came from admin quota increases and two redemption codes, with no paid orders. Most activity was 2026-11-27 to 2026-12-03. It was used again on 12-17 (388 requests), 12-21 (141), and 12-23 (76), and last on 2026-12-26 05:02 HKT. Its most used token is named `idor-1795812451`. I left the account and the `pentest` group unchanged.

## Functional problems found

### Fixed on the host

- **Duplicate schedules.** `/etc/cron.d/cachedeep-od-failover` ran the same status and reaper scripts as the systemd timers. The status script writes a shared `.tmp` file without a lock, so overlapping runs could collide. Both cron lines are commented out and the file is kept. Rollback: `timers`.
- **Reaper log was incomplete.** Only the cron runs reached `/var/log/od-channel-reaper.log`. The systemd reaper now appends there through `cachedeep-od-reaper.service.d/log.conf`. Rollback: `timers`.
- **No log rotation.** `logrotate` was not installed, so `/etc/logrotate.d` did nothing. I installed it, enabled `logrotate.timer`, added rotation for the reaper and self-heal logs, and capped the journal at 500 MB (it was 1.2 GB). Rollback: `logs`.
- **Unbounded new-api logs.** 3,502 files and 229 MB, mostly from the 2026-12-26 to 12-28 restart loop. The nightly job compresses closed logs after 2 days and deletes them after 30. The directory is now 46 MB.
- **Maintenance jobs could hang forever.** Added start timeouts: self-heal 5 min, status 2 min, reaper 15 min. The status job also writes with umask 027. Rollback: `timers`.

### Checked and working

- Health checks for new-api, routing, and the sidecar pass. The status probe runs every minute and reports ok. All 5 channels are active and the channel snapshot is current.
- The restart loop from 2026-12-26 to 2026-12-28 14:17 HKT was caused by the database being unopenable. It stopped after the earlier WAL-directory fix, and self-heal now handles that case.
- All 23 existing manual database backups pass an integrity check. Two from mid-November keep their WAL under a renamed sibling file, so the main file alone may miss the last writes.
- TLS certificates are valid until 2027-02-13 17:25 HKT. Disk has 19 GB free.

### For the code worker

1. **Self-heal (`internal/ops/host/self-heal.sh`).** Caddy and the sidecar are only checked for a running process, so a hung process is never restarted. Routing is restarted after one failed check plus 3 seconds. There is no maintenance switch, so a container stopped on purpose is started again within 30 seconds. There is no backoff if restarts keep failing.
2. **Reaper (`od-channel-health-reaper.sh`).** It can re-enable a manually disabled channel (status 2) when an old 402 or 401 reason is still stored. It replaces `other_info` wholesale. It restarts new-api on every change, which drops in-flight requests. The live copy ignores `model_mapping`; #51 fixes that, and the unmapped model still works today.
3. **Status snapshot (`od-channels-status.py`).** Use a unique temp file and a SQLite busy timeout. Its eco-log scrub scans `logs` every 3 minutes even though triggers already do this.
4. **Rollout instructions.** `admin-console/README.md` steps 1 and 6.8 assume the cron jobs are active. Drop those cron edits and keep the systemd log drop-in. Keep the `admin unix//config/caddy-admin.sock|0600` line and the `/console.html` redirect in `caddy/Caddyfile`.
5. **Pentest pricing.** `syncNewApiGroupRatio` updates only `default`, `standard`, and `promo`, so `pentest` stays at 0.25 during peak hours.
6. **Status alerts (`status-history.js`).** One failed or degraded probe sends an outage email. The state is saved before sending and a non-2xx response from Resend is ignored, so a failed alert is never retried. The probe runs inside the sidecar, so nothing alerts if the sidecar or the host is down.
7. **Status probe token.** Replace the unlimited root token with a capped token on a dedicated user.
8. **Sidecar file modes.** Write data files with mode 0640.
9. **Caddy fallback.** Unknown paths return the home page with 200.
10. **Channel naming.** Channel 5 is tagged `od-plus-4` but named `OD Go Plus #5`, the same name as channel 6.

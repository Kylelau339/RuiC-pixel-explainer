# CacheDeep Current Ops Runbook

Updated: 2026-12-29 (Asia/Taipei)  
Repository: `Kylelau339/RuiC-pixel-explainer` (`main` after merging PRs #54–#57)

> Historical docs under `handoff-2026-12-29/store-docs/` (`backend-runbook.md`, `deploy-handoff.md`, `vps-live.md`) contain superseded notes (Debian 12, Postgres/Redis requirement, `deepseek-flash`, `console.html`, "no VPS yet"). Use **this file** and the live VPS as the source of truth. Never commit or paste secrets, tokens, TOTP seeds, or passwords.

## 1. Production Topology

| Component | Live Location / URL | Notes |
| --- | --- | --- |
| Domain & DNS | `cachedeep.com` (Cloudflare) | `@`/`www` orange cloud; `api` DNS-only grey cloud |
| VPS | 野草云 LucidaCloud HK, `83.229.125.201` (Debian 13) | 2 vCPU / 4 GB RAM / 2 GB `/swapfile` |
| Static Frontend | `/opt/cachedeep/frontend-live` | Export from `internal/cachedeep-web/` |
| Customer Console | `https://cachedeep.com/console/` | Legacy `/console.html` redirects |
| API Gateway | `https://api.cachedeep.com/v1` | Caddy → `cachedeep-routing` (`127.0.0.1:8788`) → `new-api` (`127.0.0.1:3001`) |
| New API DB | `/opt/cachedeep/new-api/data/one-api.db` | **SQLite** (decision: stay on SQLite + add off-host encrypted `.backup`) |
| Pay / Auth Sidecar | `cachedeep-opcpay` (`127.0.0.1:8790`) | `/opt/cachedeep/opcpay-sidecar` |
| Admin Console | `https://admin.cachedeep.com/admin/` | `cachedeep-admin` container; `cachedeep.com/admin` returns 404 |
| Caddy | `cachedeep-caddy` (host net) | `/opt/cachedeep/caddy/Caddyfile` (validate + write in place + reload) |
| Stock New API Admin | SSH tunnel only | `ssh -L 3001:127.0.0.1:3001 root@83.229.125.201` → `http://127.0.0.1:3001` |

Secrets live exclusively under `/opt/cachedeep/secrets/` (`chmod 600`) and are never checked into git.

## 2. Public Models & Eco Auto-Routing

Only two public model IDs are exposed in `/v1/models`, docs, console, and status:

| Public ID | Internal Upstream Routing | Pricing Lock |
| --- | --- | --- |
| `deepseek-v4.1-flash` | ordinary text and `vision` → `deepseek-v4.1-flash-eco`; clearly hard (`score >= 90`) or very long last-user turn (`>= 8000` est. tokens) → `deepseek-v4.1-flash` (mapped by channels to `deepseek-v4.1-flash-1214`) | Half official in both peak (`$0.15/$0.003/$0.60`) & off-peak (`$0.075/$0.0015/$0.30`) per 1M |
| `kimi-k3.2-flash` | `cd-kimi-<id>` clone channels → `kimi-k3.2-flash-eco` | Flat at DeepSeek peak; `/v1/chat/completions` only; max output 32,000; `json_schema` refused |

Key routing invariants (PR #57):

- Complexity scoring reads the **last user turn only** (`T_simple = 90`). Ordinary DeepSeek text stays on Eco.
- DeepSeek ↔ Kimi cross-fallback is the last gateway: retry the requested provider first, and switch only after that provider is exhausted.
- `/v1/responses` scores `input`, `max_output_tokens`, and vision asks in `instructions`; `/v1/messages` counts `type: "image"` as vision.
- Channels `1, 2, 4, 5, 6` map **only** `deepseek-v4.1-flash` → `deepseek-v4.1-flash-1214`. Eco is **not** rewritten to 1214.
- On Eco upstream calls, a positive `max_tokens < 1024` is temporarily raised to `1024` (reasoning budget). On Eco failure, retry once as public Flash (1214) restoring the client's original `max_tokens`.
- Pass engine default: `eco_served_by_1214 = false` (Eco billed at `0.27×`).
- Internal IDs (`*-eco`, `*-1214`, `*-eco-1214`) are rejected directly and scrubbed from responses.
- Keep `deepseek-v4.1-flash-eco-1214` cost multiplier at conservative `1×` until OpenDesign publishes it on public Coding Plan pages.

## 3. OpenDesign Accounts & Plan Windows

| Channels | Live Plan | 7-Day Window | 5-Hour Window |
| --- | --- | --- | --- |
| 1, 2 | Plus | 20 credits (`$74` headline) | None |
| 4, 5, 6 | Go | 15 credits (`$55` headline) | 5 credits (`$18` headline) |

Total 7-day pass pool budget: `2 × 20 + 3 × 15 = 85 credits`. Live quota reads require `CD_OD_QUOTA=1` and the `ca-certificates` package in the `admin-console` image (PR #56).

## 4. Admin Console Auth & Features (PRs #54–#56)

- Login supports **username + password + TOTP** and **single authorized owner email + one-time code** (Resend; cannot replace an existing authenticator).
- Upstream page supports **sequential OpenDesign account connect** (channel IDs shown in card/dialog titles).
- Status page probe interval toggle supports **10 minutes** or **1 hour** (owner-only via `/admin/api/network/probe-interval` → sidecar `PUT /api/status-history/interval`).

## 5. Local Testing

Requires Node `>= 22.13` (tested on Node `24.24.0`).

```powershell
# Admin console (zero deps)
cd admin-console
npm test

# Routing proxy (zero deps)
cd internal/routing-proxy
npm test

# OPCPay sidecar (Windows: use Git Bash for assert:detectors)
cd opcpay-sidecar
npm install
node lib/admin-detectors.test.mjs
# ... remaining test scripts listed in package.json
& "C:\Program Files\Git\bin\bash.exe" scripts/assert-admin-detectors-route.sh .
```

## 6. Safe Overlay Deployment Checklist

1. Pause maintenance timers before edits: `cachedeep-self-heal.timer` and `cachedeep-od-reaper.timer`.
2. Back up target files, config, and SQLite (`sqlite3 .backup`) to `/opt/cachedeep/backups/`.
3. **Diff against LIVE before every `scp`** — never overwrite whole `admin.js`, `opcpay-sidecar/server.js`, or live `docker-compose.yml` from a partial branch.
4. For `routing-proxy`, keep live `package.json` and `Dockerfile` unless intentionally changing them.
5. Rebuild modified service: `docker compose up -d --build`.
6. For `caddy/Caddyfile`: `caddy validate` → overwrite in place (preserve bind-mount inode) → `caddy reload`.
7. Verify health:
   - `curl -sf http://127.0.0.1:8788/health`
   - `curl -sf http://127.0.0.1:8790/health`
   - `curl -sf https://api.cachedeep.com/v1/models` (only `deepseek-v4.1-flash` and `kimi-k3.2-flash`)
   - After any `opcpay-sidecar/server.js` edit, run `opcpay-sidecar/scripts/assert-admin-detectors-route.sh` (must return HTTP 200).
8. Smoke test: easy text (Eco), image (Eco), complex/long text (1214), Kimi (Kimi Eco).
9. Resume `cachedeep-self-heal.timer` and `cachedeep-od-reaper.timer`.

## 7. Open Operational Follow-Ups

- **Verify `/v1/responses` & `/v1/messages` upstream support:** currently return 503 because channel `advanced_routes` lists only `/v1/chat/completions`. Test single canary against `amr-link.open-design.ai`; if supported, enable on DeepSeek channels only (never Kimi clones).
- **Rename channels 4, 5, 6:** set labels to `OD Go #3/#4/#5` and tier to `Go`.
- **Replace unlimited root `status-probe` token 352:** create non-admin capped probe user, update `/opt/cachedeep/secrets/status-probe.env`, disable token 352, optionally set `CD_STATUS_HEARTBEAT_URL`.
- **Live pass settlement check:** run 1 easy + 1 complex request with a controlled pass test key to confirm `eco` (0.27×) vs `1214` (0.42×) settlement.
- **Eco empty-reply fallback:** add retry to 1214 if Eco returns HTTP 200 with empty content even at `max_tokens >= 1024`.
- **Security/ops backlog (from `handoff-2026-12-29/internal/admin-review/final-operations.md`):** verify operator `stepUp` on token create/rotate/delete, owner-only guards on `mapping`/pool templates/alert rules, `headerOverride` audit redaction, and Stripe refund 5xx `needs_review` idempotency.
- **Automated off-host SQLite backups:** daily `sqlite3 .backup` encrypted upload to Cloudflare R2 (or equivalent).

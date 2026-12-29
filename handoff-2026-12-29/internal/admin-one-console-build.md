---
cursor:
  subagentId: "bc-8d72b1d9-f107-5dce-80de-976dac4a3c78"
---

# Admin one-console build proof

PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/48 (`cursor/admin-one-console-3c78`, commit `48f15f9`), stacked on PR #49 (`cursor/kimi-public-model-604a` at `f6e01a8`)
Code: `admin-console/`, plus supporting changes in `internal/routing-proxy/`, `opcpay-sidecar/`, and `internal/ops/`.
Screenshots: `media/admin/one-console-login.png` and `media/admin/one-console-overview.png`.

## Shape

- A new, dependency-free Node 22 app with its own frontend and `/admin/api/`. It does not reuse the old admin pages.
- Operators live in the console's own SQLite database. Passwords use scrypt. Owners and operators must enroll in TOTP, and TOTP secrets are encrypted at rest. Roles are viewer, operator, and owner. Sessions use an HttpOnly, SameSite=Strict `cd_ops_session` cookie scoped to `/admin`, with a CSRF header and an origin check. Actions are audited with before and after values and redacted secrets.
- The New API ledger and sidecar records are read directly. Live changes go through the New API admin API and the sidecar's admin endpoints with a dedicated server-side token. Customer status, deletion, 2FA reset, and API token changes use a narrow ledger writer, and the sensitive ones require the operator's own two-factor code.
- `CD_ADMIN_WRITES` defaults off. Live mutations then return 423. Console-owned records stay editable.

## Test setup

- A sanitized copy of the live `one-api.db`, sidecar data, config, route-mix, and probe history was taken from the VPS. The VPS was only inspected.
- One instance ran against that pristine copy.
- A second instance ran with writes on against a writable copy, a local New API v1.0.0-rc.51, the updated sidecar and routing proxy, a mock upstream, and a mail sink. A local Caddy used the live Caddyfile with the full cutover applied.
- A third instance ran against the PR #47 sidecar to check pass support.
- The Docker image was built and run as uid 8795 with a read-only root filesystem and dropped capabilities, after `deploy/prepare-host.sh` prepared a copy of the host directories.

## Results

- `admin-console` `npm test`: 45/45 pass. `internal/routing-proxy` `npm test`: 22/22 pass. `opcpay-sidecar` `npm test` passes.
- The console on its own host shows the admin login directly, including in a browser signed in to the customer console. Customer credentials and sessions cannot use `/admin/api`.
- Every page and tab was opened in a browser as owner and viewer with no script errors. 87 dialogs and drawers were opened, and the edit forms were submitted. Balance changes, token creation, customer creation, membership tiers, campaigns, promo and redeem codes, snapshots, refunds, and model edits were completed through the UI. Dark mode and a 390px mobile layout were checked.
- On the pristine snapshot, 30-day revenue is $16.99, fees $0.17, and customer credits 14.6 against 151.8 internal credits, matching the cost review. With tier-based fees, 30-day subscription cost is $45.08 and profit −$28.29.
- In the container, every section loaded, a token write reached the ledger, and memory use was about 196 MB of the 512 MB limit.

## Kimi as a second public model

- PR #49 owns Kimi. The console mirrors `kimi-k3.2-flash` once `cd-kimi-<id>` clones exist and never attaches, prices, or withdraws it.
- Kimi's price follows the current DeepSeek peak price and the cache-hit-free promotion.
- Upstream `kimi-k3.2-flash-eco` costs 0.42× plan and 1.0 wallet, read from `logs.other.admin_info.cd_upstream_model`.
- Clones count toward their source account for usage, cost, quota, and exhaustion. Channel operations on the source apply to the clone.
- 總覽, 成本與營收, and the customer drawer show revenue and cost per public model.
- On the local stack with #49's clones applied, Kimi chat returned `kimi-k3.2-flash`, and `enable-kimi-model.py --sync` found nothing to change after console edits, status changes, channel creation, and membership sync.

## Review fixes

### Cost and quota (`admin-review/cost-quota.md`)

- Cash cost comes from each account's subscription fee, and credit usage is reported separately.
- Credits use the multiplier of `logs.other.upstream_model_name`, with route-mix filling gaps in older logs.
- Internal accounts are excluded from customer figures and shown separately. The list is editable.
- Tier budgets were corrected, and each account's tier, fee, and budget are editable.
- Customer margin uses FIFO funding lots, and promo and grant costs are broken out.
- Quota is estimated automatically from usage, detects 402 exhaustion, and recalibrates from snapshots and exhaustion events.

### Operations (`admin-review/operations.md`)

- Models can be drafted, tested, published, and withdrawn end to end.
- Pools carry channel templates, and new channels are tested before they go live.
- Customer enable and disable, deletion, 2FA reset, and token management work without a New API password.
- Operator spending is capped, money actions are idempotent, and refunds run through the sidecar with partial amounts and review states.
- Pass operations appear when the sidecar provides them. PR #47 was not merged.
- Routing and gateway settings are editable through a runtime file. The routing proxy is based on the live `/opt/cachedeep/routing-proxy` code and behaves as before when that file is absent.
- Login hardening, campaign drafts and rollback, broader monitoring, group coverage checks, customer email, a non-root container, the remaining New API operations, old-admin parity, PR #46 compatibility, holidays, and readiness checks were addressed.
- Cutover now blocks the old admin routes and limits `api.cachedeep.com/api*` to customer routes. Rollback stops campaigns and the container and exports console state.

### Design (`admin-review/design.md`)

All 23 fixes were applied: review steps and confirmations, a safer rate-limit editor, reliable filters, attention items on 總覽, separated order types, rebuilt charts, in-place refresh with freshness, top-layer toasts, persistent filters, sortable tables, mobile layouts, error and loading states, clearer upstream accounts, reorganized finance, a tabbed customer drawer, consistent terminology, accessibility, quieter banners, better forms, linked notifications, scoped range controls, a refined shell, and uptime aligned with the public status page.

## Recheck fixes

- `recheck-cost.md`: clone-to-source accounting, paired channel operations, one Kimi pricing owner, Kimi in the cache-hit-free promotion, no console-side Kimi rollout, and a merged proxy, sidecar, and reaper.
- `recheck-operations.md`: live sidecar `package.json` and probe interval, an explicit deploy file list with backup, a systemd drop-in for the reaper log, dedicated model channels disabled with their mapping kept, membership groups on every `default` channel, additional model pricing in the sidecar, a safer rollback, and refunds that stop when the sidecar is unreachable. #46 and #47 conflicts are documented in the PR description.
- `recheck-design.md`: tiered channel priorities with a review step, edited scheduled campaigns returning to draft, persistent batch selection with named confirmations and step-up for batch delete, review steps for tokens, membership, refunds, and passes, and the restored estimate disclaimer.

## Final review fixes

- `final-cost.md`: one ordered deploy list, retried campaign rollbacks and billing syncs, sidecar-owned tier ratios, dated cost history, corrected wallet and quota estimates, cash-cost pricing grids, fixed-group model prices, consistent refund handling, owner-only cost inputs, tier-based fees, tested Kimi clones, and the reporting fixes.
- `final-operations.md`: dedicated channels for new models, python3 rollback, owner-only signup invites, channel overrides, pools, billing groups and alert rules, usable token groups, New API-compatible credential and model parsing, safer refund retries, job health, scrubbed mapped model IDs, a separate admin host, token step-up, redacted overrides, and the monitoring and recovery fixes.
- `final-usage.md`: log drill-downs and filters, clearer refunds, account creation, period comparisons, Kimi routing, account and customer drawer actions, consistent counts, per-model views, complete creation reviews, campaign visibility, order filters, and the remaining labels and polish.
- The three Bugbot findings on `2ff6714` and the refunded-revenue finding on `ada6c59` are fixed and resolved.

## Customer compatibility

Checked through the local cutover Caddy:

- Without additional published models, `/v1` behaves as on #49: DeepSeek and Kimi are served by their own handling.
- The customer console loaded and its New API and `/api/pay` calls succeeded. `/api/pay/product` returned 401 because the local stack uses a dummy OPCPay key.
- Old admin routes, `cachedeep.com/admin`, and admin write methods returned 404, and `api.cachedeep.com/api/option/` returned 403. New API admin user routes are no longer forwarded.

## Left open

- The gateway deny list still fails open when the ledger cannot be read. It is documented as a secondary control.
- #46 and #47 still conflict with this stack and need rebasing before they merge.
- Membership is a configurable tier system based on New API groups. There is no paid subscription product.
- Quota remains an estimate because OpenDesign offers no quota API.
- The live snapshot's 24h probe uptime is low, and the overview screenshot reflects that.

## Cutover blockers

1. Kyle's separate go-live approval.
2. A dedicated New API token with the scopes listed in `admin-console/README.md`.
3. Running `deploy/prepare-host.sh` and the container on the VPS and checking it over an SSH tunnel before switching Caddy.
4. Deploying the sidecar, routing proxy, and ops script files listed in `admin-console/README.md`, which include #49.
5. Pointing `admin.cachedeep.com` at the VPS.
6. Confirming each upstream account's tier and fee and the internal-account list in the console.
7. Enabling `CD_ADMIN_WRITES=1` after cutover.

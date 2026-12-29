---
cursor:
  subagentId: "bc-3c4d7eed-914e-5a1b-9337-9bfe9c8c96ff"
---

# OpenDesign login and status check

Checked and deployed on 2026-12-29, 15:00–15:21 Asia/Taipei. Host `83.229.125.201`. No secrets, activation links, or device codes are recorded here.

PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/56
Branch: `cursor/od-login-status-96ff`
Head: `8fe9add`

## Login cause

Kyle could not start OpenDesign device login. The dialog showed the generic failure because `vela login` exited before printing an activation link.

The admin image had no CA certificate bundle. Vela is a Go binary and uses the system bundle. Node can call OpenDesign because it ships its own CAs. Inside the old container, Vela failed TLS verification. The console mapped that early exit to `login_unavailable`.

Audit earlier the same day showed two owner login attempts on channel 1, both ending as `login_unavailable`. No OpenDesign credential was stored.

## Login fix, live

- Admin image installs `ca-certificates`.
- Vela is started with `SSL_CERT_FILE` and `SSL_CERT_DIR` pointing at that bundle.
- A certificate or TLS failure now returns `login_tls` instead of the generic message.

After the rebuild, a direct `vela login` inside `cachedeep-admin` reached the activation step in about 600 ms. The process was stopped before approval. The link and code were not printed. This did not complete Kyle's channel login.

## Status page

The public page said partial degradation while the five admin service cards said normal. Those cards only ping connectivity. The Flash probe is a real completion. A successful completion slower than 2500 ms is recorded as degraded.

- 2026-12-29 14:46 HKT: real completion succeeded in 2883 ms, so the sample was degraded.
- 2026-12-29 15:04 HKT: real completion succeeded in 2538 ms, again degraded.
- 2026-12-29 15:09 HKT and 15:19 HKT: real completions succeeded under 2500 ms, state ok.
- Dec 26–28 red day bars are earlier real failures. History was not rewritten.

The server probe defaults to every 10 minutes. The owner can switch the admin status page to every hour. The public page can choose how often that browser runs a real check. The public choice does not change the server schedule.

## Deploy

Live admin already had unmerged email-login files. The deploy overlaid only the changed admin files and rebuilt the image from the live tree.

Email-login `auth.js` on the live host matches PR #54 head `229a6cc`. That file was left in place.

The running admin container started at 15:08:54 Asia/Taipei and was still that same container at 15:20. No later admin file change was present. At 15:21 the container still had:

- CA bundle
- OpenDesign TLS login fix
- status interval route and the 10-minute / hourly control
- email login on the login page

A 15:10 rebuild was not visible as a later container start. No redeploy was required after that check.

Sidecar was rebuilt with the interval API. `assert-admin-detectors-route.sh` returned OK. Public status files were copied onto `frontend-live`.

Backup of the pre-change files: `/opt/cachedeep/backups/od-login-status-20261229T070040Z/`.

## What Kyle should retry

1. Open https://admin.cachedeep.com/admin/ and sign in.
2. Open 上游.
3. Use 依序連接剩餘帳號, or open a channel card and choose 連接 OpenDesign.
4. Choose 開始登入, complete the console verification, then approve the OpenDesign prompt.
5. Repeat for channels 1, 2, 4, 5, and 6. The Kimi clone channels use the source account login.

The interval control is on 速度與網絡, next to 立即探測.

## Smoke check

Passed without Kyle's password:

- Public pages `/`, `/docs/`, `/pricing/`, `/status/`, `/console/`, `/deepselect/` returned 200.
- Status page rendered the last real result. After the language update, the rendered line followed the page language.
- Payment health, product catalog (5 charging options), and capabilities returned 200.
- Pass status returned enabled and configured.
- Auth config reported live Turnstile and live mail.
- Unauthenticated `/v1/models` and chat completions returned 401.
- A status probe and later cron probes completed a real Flash request.
- Kimi history was ok.
- Admin login page loaded with account login and email login. Unauthenticated admin APIs returned 401.
- Detectors route stayed available.

## Signed-in check, 15:29 Asia/Taipei

Kyle did not retest. Checks used a short-lived server-side session for an existing QA customer and a short-lived admin session. Both were revoked or deleted afterward. No password, key, cookie, or device code was recorded.

Passed:

- Signed-in customer console loaded the QA account. Dashboard, tokens, usage, credits, and settings panels rendered. Token names and the Flash usage row were visible.
- A real customer-key completion of `deepseek-v4.1-flash` returned HTTP 200 in 1684 ms with a completion choice. The usage log then showed that request.
- Console usage and data APIs returned 200. Pay session opened for that customer. Wallet balance read succeeded.
- Pricing and console checkout surfaces rendered. An unpaid Stripe checkout start returned HTTP 200 and a `checkout.stripe.com` URL. No payment was made.
- Signed-in pass status was enabled and configured. Plans returned 2. Dashboard showed no active pass for the QA account, which matches that account. Entitlement, access, product, and pass orders returned 200.
- Signed-in admin pages returned 200 and rendered: overview, upstream, finance, customers, orders, passes, tokens, models, pricing, network, logs, notifications, and settings. Network showed the probe interval control, current interval 10 minutes, and state ok. Unauthenticated admin overview stayed 401.
- OpenDesign login start inside the admin container reached the activation step. The process was stopped. TLS failure was absent. Approval was not started.

`/api/pay/pass/me` returned 404. The live pass routes used by the console are dashboard, entitlement, plans, and access, and those passed.

Still needs Kyle:

- Approve the OpenDesign device login in his own browser.
- The server interval was read, not switched, so the live 10-minute schedule stayed unchanged.

No regression from the recent deploys was found, so nothing was redeployed. Public status at 15:29 was overall ok, interval 10, latest sample ok at 1161 ms with completion ok.

No live function from this change was left broken. The 15:04 sample was a real slow success, not a failed deploy.

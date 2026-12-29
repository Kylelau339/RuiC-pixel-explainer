---
name: OpenDesign live quota in the admin console
overview: "Let an owner connect each OpenDesign upstream account from inside the admin console and read its real Coding Plan balance through OpenDesign's Vela CLI. The console shows a remaining percentage, tier, reset time, last successful read, and a stale or error state, and uses live readings to calibrate the local estimate that serves as the fallback. Credentials are encrypted on the server, and the feature is off by default."
todos:
  - id: reader
    content: "Build the quota reader around vela billing funding-check, the read behind od workspace billing preflight, and parse both response shapes"
    status: completed
  - id: percentage
    content: "Store and show only remainingCredits / limitCredits as a one-decimal percentage, with no unit conversion"
    status: completed
  - id: console-login
    content: "Run the OpenDesign device login inside the console behind owner auth and step-up verification"
    status: completed
  - id: workspaces
    content: "List workspaces during connection, handle zero, one, or several, and warn when two accounts share one"
    status: completed
  - id: credentials
    content: "Encrypt credentials at rest outside the repository and delete them on disconnect"
    status: completed
  - id: deploy
    content: "Include Vela and the credential mount in the normal admin-console deployment, with the feature off by default"
    status: completed
  - id: scheduler
    content: "Add a persisted 30-minute schedule with spacing, backoff, a daily cap, and pauses on rate limits and rejected credentials"
    status: completed
  - id: fallback
    content: "Mark stale and failed readings and fall back to the labelled local estimate"
    status: completed
  - id: calibration
    content: "Use live readings as the estimate's baseline and reset time and to calibrate its usage factor"
    status: completed
  - id: audit-alerts
    content: "Audit connection events and alert on low live quota and dead credentials"
    status: completed
  - id: ui
    content: "Show the figures and states on the 上游 and 總覽 pages in written Chinese"
    status: completed
  - id: tests
    content: "Cover the reader, login flow, workspaces, vault, stale handling, calibration, and display with fixtures"
    status: completed
  - id: approve-storage
    content: "Kyle decides whether OpenDesign account credentials may be stored on the VPS"
    status: pending
  - id: connect-first
    content: "After approval and deployment, Kyle connects one account and confirms its reading against OpenDesign"
    status: pending
---

# OpenDesign live quota in the admin console

## Goal

Each upstream account in the admin console can show the remaining Coding Plan quota that OpenDesign itself reports. Operators can tell at a glance whether a number is a live reading or the local estimate, and how old the live reading is.

## Source

The approved source is `od workspace billing preflight --workspace <id> --json`. In OpenDesign v0.27.4 and on `main`, the daemon serves that command with Vela's funding check. The console runs that same read directly:

```sh
vela billing funding-check --workspace-id <id> --format json
```

Running Vela directly avoids keeping one OpenDesign daemon alive per account. The parser accepts both the wrapped `{ preflight: ... }` output of `od` and the bare object printed by Vela.

## Connecting an account

1. An owner clicks 連接 OpenDesign on an account and then 開始登入. The console asks for the owner's two-factor code, or the password where two-factor is not required.
2. The server starts `vela login` in a private scratch directory. The dialog shows the activation link, the code, and a 15-minute countdown.
3. The dialog polls the server. When Vela reports approval, the server lists the account's workspaces.
4. The owner picks a workspace. The server reads its quota once, then encrypts and saves the credential and connects the account.

Only one login runs at a time, and only the owner who started it can see or finish it. Starts are at least 20 seconds apart and limited to 20 a day. Closing the dialog cancels the login and discards the unsaved credential, even if the login was still starting. A save already under way may finish; if it fails, the login is cancelled. Disconnecting the account or stopping the console discards a save in progress. The link and code are never stored or audited.

`bin/od-quota.js`, run with `docker exec` in the console container, remains a fallback for storing a credential from the server shell.

## Workspaces

Vela CLI 0.1.15 is distributed only as a binary, and its source repository (`nexu-io/vela`) is not public. Its command list and embedded command files contain no command that lists workspaces, and every billing command needs a workspace id. The OpenDesign daemon gets the list with `GET /api/v1/workspaces` using the same session (`apps/daemon/src/collab/vela-workspace-context.ts`). The console makes that one request while connecting, only to `https://amr-api.open-design.ai`, and does not repeat it during scheduled reads.

Removed memberships and deleted workspaces are left out, and the personal workspace is listed first.

| Workspaces | Behaviour |
|---|---|
| None | The login ends with an explanation and nothing is saved. |
| One | Connected directly, unless another account already uses it. |
| Several | The owner chooses one. |
| Listing failed | The owner can retry or enter a workspace id. |

Choosing a workspace that another account uses requires confirmation. Both accounts then show a shared-workspace warning and share one read per interval.

## Data

- Only `remainingCredits / limitCredits` is kept, computed with integer arithmetic to one decimal. A partial balance is clamped to 0.1–99.9%, so rounding never shows an empty or full plan by mistake. Raw units are discarded and no conversion to console credits is applied.
- When several windows exist, the lowest percentage is the headline figure and the detail view lists every window.
- Any well-formed tier name is accepted, including newer ones such as `ultra_400`.
- A response is rejected when the schema, workspace identity, funding source, window values, or timestamp are unexpected. A rejected response is an error and is never shown as 0%.
- Readings are stored in their own `od_quota` record.

## Credential storage

- Each credential is stored as `<profile>/credential.enc` in the `cachedeep-od-quota` Docker volume, mounted at `/var/lib/cachedeep-od-quota`, owned by uid 8795 with file mode 600 and directories 700. A sibling `workspace.json` holds the workspace id and name and the OpenDesign account email.
- The file is encrypted with AES-256-GCM. The key is derived with HKDF from `CD_ADMIN_SECRET_KEY`, and the profile name is bound into the ciphertext. The feature refuses to run without that key.
- A decrypted copy exists only in a private directory on the container's `/tmp` tmpfs while Vela runs, and is deleted afterwards.
- The directory is refused if it sits inside the application, any git repository, or the console data directory that is backed up.
- Vela runs with a minimal environment. Its output is reduced to a fixed error code.
- Disconnecting or replacing a connection runs `vela logout` and deletes the stored credential.
- A connection is bound to the account's channel and upstream key fingerprint. If either changes, reads stop until an owner reconnects.

Encryption protects copies of the credential directory. Someone who controls the running console or holds `CD_ADMIN_SECRET_KEY` can still decrypt it.

## Deployment

The normal `admin-console/Dockerfile` now uses Debian and includes Vela 0.1.15, verified against its pinned checksum. `docker-compose.yml` mounts the `cachedeep-od-quota` volume, which Docker creates on the first start with the private ownership set in the image, so no host directory has to be prepared. `CD_OD_QUOTA` defaults to off. Turning it off later shows connected accounts as 已停用 without raising alerts.

## Refresh schedule

Each connected workspace is read every **30 minutes**, plus up to 3 minutes of random jitter.

Why 30 minutes: the Coding Plan window is 7 days, so half-hourly readings are frequent enough to watch drain, and this is the cautious end of the 15–30 minute range from the earlier research. It costs 48 reads per workspace per day. OpenDesign does not publish a rate limit for this command, so the schedule stays well below interactive use.

Safeguards:

- One read at a time, at least 60 seconds between any two reads.
- The schedule is saved before each read, so restarts do not add reads.
- Limits are tracked per workspace, so reconnecting cannot reset the daily cap. A rejection is tracked per credential, so another credential on a shared workspace does not clear it.
- Manual reads have a 10-minute cooldown and respect backoff. Each workspace is capped at 60 reads per Hong Kong day.
- Failures back off to 1, 2, 4, and then 6 hours.
- A 429 pauses every account for 2 hours. Three consecutive failures pause every account for 1 hour.
- A 401 or 403 stops that credential until an owner signs in again. The console never signs in by itself.
- Each read times out after 30 seconds.

## Freshness and fallback

| State | Meaning | Figure shown |
|---|---|---|
| 未連接 | No credential linked | 估算 |
| 等待首次讀取 | Linked, first read pending | 估算 |
| 即時 | Successful read within 75 minutes | 即時讀數, with 估算 beside it |
| 讀數已過期 | Older than 75 minutes, a window has reset, or the logs report exhaustion while the reading is positive | 估算, with 上次即時讀數 beside it |
| 讀取失敗 | The last read failed | 估算, with the previous reading marked invalid |
| 已停用 | The feature was turned off | 估算 |

75 minutes allows one missed cycle before a reading is treated as stale.

## Calibrating the estimate

- The latest live reading of the weekly window becomes the estimate's baseline. Later usage from the request logs is subtracted from it, so the fallback continues from the last real figure.
- The live reset time becomes the estimate's window anchor unless a newer manual or snapshot anchor exists. A 5-hour window is anchored the same way.
- When the live percentage falls by at least 10 points within one window, the drop is compared with logged usage and blended into the estimate's calibration factor, using the same weighting and limits as snapshot calibration.
- The estimated bonus balance replays earlier windows with the same live reset time, calibration factor, and one stored live reading per window.
- Readings from a different known plan tier are not used for calibration.
- Live calibration is kept apart from the snapshot history and does not change cost accounting or routing. The pass sync, which reads the estimate, sees the calibrated estimate.

## Alerts

- While a live reading is fresh, low and empty quota alerts use the live percentage and follow the existing 上游剩餘額度過低 rule.
- A rejected, missing, or unreadable credential raises the OpenDesign 登入憑證失效 alert, sent by email at most once a day.
- Other failures and aged readings raise an in-app warning.
- A tier mismatch and a shared workspace appear as warnings on the account.

## Audit log

| Action | When |
|---|---|
| `account.od_login` | An owner starts a login |
| `account.od_login_cancel` | The owner cancels it |
| `account.od_login_failed` | The login fails or expires |
| `account.od_connect` | A workspace is connected |
| `account.od_disconnect` | The connection is removed |
| `account.od_refresh` | A manual read is requested |
| `account.od_rejected` | OpenDesign rejects a stored credential |

Entries contain only the account, workspace, tier, and error code.

## Console

- 上游 account cards show the percentage with an 即時讀數 or 估算 label, the reset time, the OpenDesign tier, the last successful read, the state, and the secondary figure.
- The account detail has an OpenDesign 即時額度 section above 額度估算, including the OpenDesign account and workspace.
- Owners connect, sign in again, and disconnect, each with step-up verification. Operators can request a manual read.
- 總覽 and the channel list use the same labelled figure.

## Risks

- The credential is a broad OpenDesign account key. Revocation on OpenDesign's side is unconfirmed.
- The command and the workspace directory are not published integrations and may change. Failures fall back to the estimate.
- The Debian image has not been built in this environment because Docker was unavailable.

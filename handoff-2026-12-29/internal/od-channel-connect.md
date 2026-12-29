---
cursor:
  subagentId: "bc-c6bec761-5d35-52ac-8d74-a3194f70f9e6"
---

# Connect existing OpenDesign channels

Checked and prepared on 2026-12-29, 14:24–14:41 Asia/Taipei. Host `83.229.125.201`. Admin `https://admin.cachedeep.com/admin/`. No channel keys, routing, RetryTimes, or channel status were changed. No OpenDesign credential was invented. No unrelated PR was merged.

## Result

Live quota reads are on. No account is connected yet. Every existing OpenDesign channel still needs Kyle to approve a device login.

| Item | State |
|---|---|
| `CD_ADMIN_SECRET_KEY` | Already set |
| `CD_OD_QUOTA` | Turned from `0` to `1`; console recreated and healthy |
| Stored OpenDesign credentials | None in the `cachedeep-od-quota` volume |
| Console `od_quota` connections | None |
| Accounts connected in this pass | None, because no stored credential existed to attach |
| Channel keys / routing | Unchanged. `RetryTimes` stayed 4 |

Kimi clone channels share the source channel's key, so connecting the five source accounts covers all ten live channels.

## Live inventory

All ten channels are enabled, point at `https://amr-link.open-design.ai`, and have an upstream key. Channel 3 is absent.

| Channel | New API name | Console account | Plan | OpenDesign login |
|---:|---|---|---|---|
| 1 | 進階自訂 | OpenDesign Go Plus #1 | Plus | Not connected |
| 2 | OD Go Plus #2 | OD Go Plus #2 | Plus | Not connected |
| 4 | OD Go Plus #3 | OD Go Plus #3 | Go | Not connected |
| 5 | OD Go Plus #5 | OD Go Plus #5 | Go | Not connected |
| 6 | OD Go Plus #5 | OD Go Plus #5 | Go | Not connected |
| 7 | Kimi #1 | clone of channel 1 | — | Covered by channel 1 |
| 8 | Kimi #2 | clone of channel 2 | — | Covered by channel 2 |
| 9 | Kimi #4 | clone of channel 4 | — | Covered by channel 4 |
| 10 | Kimi #5 | clone of channel 5 | — | Covered by channel 5 |
| 11 | Kimi #6 | clone of channel 6 | — | Covered by channel 6 |

Channels 5 and 6 currently share the same console label. The login dialog now includes the channel id so they can be told apart.

## What Kyle still needs to approve

Five device logins, in this order:

1. Channel 1 · OpenDesign Go Plus #1
2. Channel 2 · OD Go Plus #2
3. Channel 4 · OD Go Plus #3
4. Channel 5 · OD Go Plus #5
5. Channel 6 · OD Go Plus #5

Sign in to the OpenDesign account that owns that channel. Do not reuse one OpenDesign login for a different channel. Each approval expires after 15 minutes. Each console login start needs a fresh owner two-factor code. Starts must be at least 20 seconds apart; the console waits that out automatically.

## Exact clicks

1. Open `https://admin.cachedeep.com/admin/` and sign in as owner `kyle`.
2. Open **上游**.
3. Click **依序連接剩餘帳號**.
4. Enter the owner two-factor code.
5. If the OpenDesign tab did not open, click **開啟 OpenDesign 登入頁**.
6. Sign in to the OpenDesign account for the channel named in the dialog, then approve the code shown in the console.
7. If the account has one workspace, it connects automatically. If it has several, pick one and click **連接此工作區**.
8. The console then opens the next remaining account. Repeat steps 4–7 until the banner is gone.

A single account can still be connected from its card with **連接 OpenDesign**, then **開始登入**.

After each successful login, the card should show **即時讀數**. If a workspace is already linked to another account, the console warns before attaching it.

## Console preparation

The live 上游 page now shows a remaining-account banner and **依序連接剩餘帳號**. The sequential flow starts the device login immediately after the two-factor check, then advances to the next unconnected account.

The live console already had the unmerged email-login files from PR #54. Those files were left in place. The sequential UI was rebuilt into the live image from `od-login.js`, `upstream.js`, and `ui.js`.

A later fix stops the sequence if the owner closes the dialog, waits out the 20-second login gap before asking for two-factor again, and ignores a second click while a run is already in progress. A further fix, commit `e5ddfde`, unlocks the sequence if the next account list fails to load, cancels a login that is still waiting after the owner leaves the page, and ignores a dismissed login that finishes after a newer sequence has started. The live console serves `e5ddfde`.

At 14:35 Asia/Taipei another console rebuild put `od-login.js`, `upstream.js`, and `ui.js` back to `main`, which removed **依序連接剩餘帳號**. The three fixed scripts were copied back onto the current live tree and rebuilt. The newer email-login `app.js` and `auth.js` from that rebuild were left in place. Cloudflare was purged for those script URLs. A later public fetch matched the fixed files, and the files were still in place about a minute later.

`/admin/api/bootstrap` still reports `emailLogin: true`. The console is healthy. `CD_OD_QUOTA` is still `1`. Channel ids, names, status, base URL, priority, weight, tag, and key fingerprints still match the snapshot taken before quota was turned on. `RetryTimes` is still 4. The OpenDesign credential volume is still empty, so no account connected itself.

Code for the sequential flow is on [PR #55](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/55), branch `cursor/od-channel-connect-f9e6`. `admin-console` tests: 90/90.

Owner sign-in in a browser was not completed here, because that needs Kyle's password and two-factor code. If the 上游 page still looks like the old single-account button, reload once so the browser picks up the new scripts.

---
cursor:
  subagentId: "bc-1fe5392b-226d-5db0-888c-2c826831cac7"
---

# Connecting many OpenDesign accounts to the quota reader

Checked against `Kylelau339/RuiC-pixel-explainer` at `d3a899d` (same tree as live main). No deploy, no OpenDesign login, no code change. Secrets were not read.

Kyle asked, in Chinese, whether many OpenDesign accounts can be connected, and noted that some are on the Go plan and some are on other plans.

## 1. More than one account, and any hard cap

Yes. Each console upstream account can hold its own OpenDesign connection. `createOdQuota` stores connections in `od_quota.accounts` keyed by console account id. There is no maximum on how many accounts may be linked.

What is capped:

- One device login at a time. A second start returns `od_login_busy` until the first is finished or cancelled.
- Login starts must be at least 20 seconds apart, and at most 20 starts per Hong Kong day (`LOGIN_GAP_MS`, `LOGIN_DAILY` in `/agent/repos/RuiC-pixel-explainer/admin-console/src/od-quota.js`). A cancelled or failed start still counts.
- One stored credential profile can be attached to only one console account (`profile_taken`).
- The same OpenDesign workspace may be attached to two console accounts only after an explicit confirmation. Both then share one read and show a shared-workspace warning.

## 2. Plan and tier names

The live reader and the pass pool budget do not use the same names, and they do not treat an unknown plan the same way.

### Quota reader

`parsePreflight` lowercases `codingPlan.tier` and accepts any string matching `^[a-z0-9_-]{1,32}$`. A missing tier is stored as null. The reader stores only `remainingCredits / limitCredits`. It does not look up a credit budget. A malformed tier rejects the whole reading (`invalid_response`); it is never shown as 0%.

Display uses the console pool's tier table: `/agent/repos/RuiC-pixel-explainer/admin-console/src/config.js` `DEFAULT_TIERS` is `go` (label Go, 15 weekly, 5 per 5 hours), `plus` (label Plus, 20 weekly, no 5-hour window), `pro` (45), `max` (75). The reader does not recognize the phrase "Go Plus". The fixture and the earlier trial reading use tier `plus`. If OpenDesign returns a name that is not a pool key, the card shows that raw name. A mismatch warning is raised only when the live tier is a different key that the pool already defines.

Calibration (`calibrate` in `od-quota.js`) skips a reading only when the live tier differs from the account tier and that live tier is a defined pool key. A live tier that is not in the pool still calibrates.

`tierOf` in `/agent/repos/RuiC-pixel-explainer/admin-console/src/upstream.js` falls back to **Plus** when an account tier is missing from the pool. Seeded OpenDesign accounts use `SEED_TIERS = { 1: "plus", 2: "plus", 4: "go", 5: "go", 6: "go" }`. Any other channel id seeds as **plus**, not Go.

### Pass pool budget

`/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/pass-engine-config.js` recognizes only `go`, `plus`, `pro`, and `max`:

| Tier key | 7-day credits | 5-hour credits |
|---|---:|---:|
| `go` | 15 | 5 |
| `plus` | 20 | none |
| `pro` | 45 | none |
| `max` | 75 | none |

`channelCredits` maps any other tier string to **Go** (`tier: "go"`, and the Go budget unless positive credits were also stored). `/agent/repos/RuiC-pixel-explainer/opcpay-sidecar/lib/pass-accounts.js` says a channel missing from the map counts as Go. `/agent/repos/RuiC-pixel-explainer/docs/opcpay-integration.md` states the same, and states Go Plus = 20 and Go = 15 with a 5-hour window of 5. The seed map is channels 1 and 2 as `plus`, and 4, 5, and 6 as `go` (2×20 + 3×15 = 85).

The console copies account tiers into `pool.channels` in `syncChannels` (`/agent/repos/RuiC-pixel-explainer/admin-console/src/passes.js`). That copy runs only when `CD_ADMIN_WRITES` is on, either on the 15-minute passes job or when an owner presses 同步上游資料. It writes the account's own `weeklyCredits` and `fiveHourCredits`. If weekly credits are missing, any tier other than `go` is written as 20. After the sidecar reloads the file, an unrecognized tier key is rewritten to Go. Pro and Max keep their keys because those keys are in `TIER_CREDITS`.

Live quota linking does not write the pass pool. Connecting an OpenDesign account does not change the budget.

## 3. Must each linked account match a New API channel?

Linking is per console upstream account, not per New API channel.

- An account may have `channelId` null. The connection binding is then `"none"`.
- If the account is bound to a channel, the connection stores `channelId` plus that channel's upstream key fingerprint. A later channel or key change stops reads with `channel_changed` until an owner reconnects.
- The login does not check that the OpenDesign identity is the same account as the channel's inference key. The operator is told to sign in to the matching account. Signing in to an account whose workspace is already linked warns, and can be forced.
- The pass pool still counts active OpenDesign channels from the channel snapshot, not the list of linked quota logins. A linked account with no channel does not enter the pass budget. An active channel with no map entry counts as Go.

Kyle's extra accounts are not in channels 1–6 until they exist as console accounts. The current cards are the seeded channel accounts.

## 4. How to connect them in the UI

Operator steps are in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/od-quota-console.md` and `/agent/repos/RuiC-pixel-explainer/admin-console/README.md`.

1. `CD_OD_QUOTA` must be on first. It defaults to off (`admin-console/deploy/admin-console.env.example`). Set `CD_OD_QUOTA=1` in `/opt/cachedeep/secrets/admin-console.env` and recreate the console container. `CD_ADMIN_SECRET_KEY` must also be set, or credentials cannot be encrypted and the connect dialog reports that problem. If the flag is off, the account card hides 連接 OpenDesign; the detail drawer still offers it, and the dialog only says the feature is not enabled.
2. Sign in as an owner and open 上游.
3. On that account, click 連接 OpenDesign, then 開始登入, and enter the owner's two-factor code.
4. Open the OpenDesign login page, sign in to that OpenDesign account, and approve the code within 15 minutes.
5. One workspace connects automatically. Several workspaces require choosing one. No workspace saves nothing.
6. Repeat for each account. Each account needs its own device login, because only one login runs at a time and each credential belongs to one console account.

Fallback: `docker exec -it cachedeep-admin node --disable-warning=ExperimentalWarning bin/od-quota.js login <profile>`, then attach the saved profile under 使用伺服器上已保存的憑證. That path is still one login per profile.

Connecting does not require `CD_ADMIN_WRITES`. Those routes use `own`, not `live`. Pass-pool sync does require writes.

## 5. Risk of linking many accounts

Pacing, from `OD_SCHEDULE` and the README:

- Each workspace is read every 30 minutes, plus up to 3 minutes of jitter. One read at a time, and at least 60 seconds between any two reads. The scheduler ticks once a minute and reads at most one due account.
- A reading stays live for 75 minutes. After that, after a window reset, or when logs show exhaustion, the console falls back to the labelled estimate.
- Each workspace is capped at 60 reads per Hong Kong day. Manual reads wait 10 minutes.
- Failures back off to 1, 2, 4, then 6 hours. A 429 pauses every account for 2 hours. Three consecutive non-local failures pause every account for 1 hour. A 401 or 403 stops that credential until an owner signs in again.
- OpenDesign publishes no rate limit for this read. The schedule is a conservative choice, not a measured OpenDesign quota.

With the one-read-per-minute cap, about 30 distinct workspaces fit in a 30-minute interval. More than that makes some readings older than 30 minutes. Above about 75, the queue alone can push readings past the 75-minute stale line even when every read succeeds. Shared workspaces count once.

Stale or failed reads are not shown as a live percentage. The card shows 估算, with the last live figure marked invalid when a previous reading exists.

Credential storage:

- Each connected account stores an encrypted control key in the `cachedeep-od-quota` volume, keyed from `CD_ADMIN_SECRET_KEY`. Changing that key requires reconnecting every account.
- The operator doc says the credential can access that account's workspace and billing data, and that revocation on OpenDesign's side is unconfirmed. Disconnect deletes the local copy and attempts logout; the doc says to revoke the session on OpenDesign as well.
- The feature is off by default so that decision is made before any credential is stored.
- Many accounts means many broad OpenDesign credentials on the VPS. A 429 or a short outage pauses reads for all of them together.

## What is not safe to connect yet

- Do not connect any account until Kyle has approved storing OpenDesign account credentials on the VPS, and until `CD_OD_QUOTA=1` and `CD_ADMIN_SECRET_KEY` are actually set. The operator doc requires that decision first. Revocation of the stored login on OpenDesign is unconfirmed.
- Do not treat a plan that is neither Go nor the console key `plus` as a known budget. The reader can still show a percentage for any well-formed tier name. The pass pool rewrites an unknown tier to Go (15 credits and a 5-hour window) unless the console has already stored that account's own weekly credits. A new console channel whose id is not in the seed map is created as Plus (20), which is the opposite default. Confirm the pool tier and weekly credits on the 上游 card before relying on the pass budget.
- Do not expect quota linking to add those accounts to the pass pool. The budget follows active New API channels. An account that is only logged in for quota, and is not a channel, does not change the 85-credit pool.
- Connecting more than about 30 separate workspaces will miss the 30-minute refresh. Connecting more than about 75 can make readings go stale from queueing alone. The daily login cap is 20 starts, so a large batch cannot be finished in one day.
- A plan whose OpenDesign tier string is not `go`, `plus`, `pro`, or `max` should be checked on the first successful read. If the live name does not match the account tier key, calibration and the mismatch warning may not behave as the operator expects, and the pass map may coerce the name to Go on reload.

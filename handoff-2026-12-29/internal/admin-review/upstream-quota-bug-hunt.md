---
cursor:
  subagentId: "bc-d99a99f1-02a1-5728-b7d2-01fd8c41f2ef"
---

# Upstream and quota bug hunt

Paths are relative to `/agent/repos/RuiC-pixel-explainer`. Line numbers match the working tree, including its uncommitted changes.

## Known leads

- **Cancel during `saving`:** confirmed, and deliberate. `admin-console/src/od-quota.js:754-757` lets an in-progress save finish, and `admin-console/public/assets/pages/od-login.js:25-32` waits for it and reports the connection. Only a failed save is cancelled. If closing should discard it, call `endLogin(s, "cancelled")` there as `disconnect()` already does.
- **Reattach during `forget()`:** confirmed (1).
- **CLI interrupt leaves a decrypted copy:** confirmed (2).

## Findings

1. **`admin-console/src/od-quota.js:538-545`** — `forget()` checks usage, then awaits logout for up to 10s before `vault.remove`. Meanwhile `status()` (`:925`) offers the profile and `connect()` can attach it. The new connection then becomes `credential_missing`. Reproduced. **Fix:** track profiles being forgotten, exclude them from `status()`, and reject them in `connect()`.
2. **`admin-console/bin/od-quota.js:83-101`** — SIGINT during `check`, `workspace`, or `remove` kills Node before `withCredential`'s `finally`, leaving `/tmp/odq-home-*/config.json`. Vela is spawned detached (`admin-console/src/od-quota.js:89`) and keeps running. Reproduced. **Fix:** on SIGINT/SIGTERM abort the read through a shared `AbortController` so the `finally` runs.
3. **`admin-console/bin/od-quota.js:40-66`** — After approval, the SIGINT handler only cancels the finished login child. Ctrl-C during the workspace listing or quota check is swallowed and the profile is still saved. Reproduced. **Fix:** set a cancelled flag, abort the follow-up read, and skip `vault.save`.
4. **`admin-console/src/quota.js:479-481`** — With no reset anchor, `estimate()` ignores snapshots and live readings. A 30% snapshot without a reset time leaves the estimate at 100%, while the UI says the estimate was calibrated (`admin-console/public/assets/pages/upstream.js:133`). Reproduced. **Fix:** use the latest snapshot or live reading inside the rolling window as the baseline when `a` is null.
5. **`admin-console/public/assets/pages/upstream.js:127`** — The snapshot form prefills the previous `paygUsd`. `admin-console/src/quota.js:406,428` treats each snapshot as an absolute wallet balance, so accepting the default erases a later wallet top-up and its overflow cost. Reproduced. **Fix:** add wallet payments made since the last snapshot to the prefill.
6. **`admin-console/src/od-quota.js:860`** — `nextAt` is still reported for archived accounts and for `credential_missing`, `credential_insecure`, and `workspace_missing`, which `tick()` (`:500-505`) never reads. The drawer shows a 下次讀取 time (`admin-console/public/assets/pages/upstream.js:78`). **Fix:** return 0 when `acc?.archived` or `!p.ok`.
7. **`admin-console/public/assets/quota-display.js:17`** — The exhausted-stale copy says it is waiting for the next read. `admin-console/src/od-quota.js:854` keeps every later positive read stale while the estimate stays exhausted, and `observeLive` never clears that. **Fix:** clear `c.exhausted` on a later positive live reading, or change the copy.
8. **`admin-console/public/assets/pages/od-login.js:99`** — Attaching a saved profile whose first read fails toasts 「已連接，稍後會自動讀取」. If the credential was rejected, no automatic read follows. **Fix:** show `r.error.text` when `r.state === "error"`.
9. **`admin-console/src/od-quota.js:680`** — When the automatic single-workspace save hits `od_quota_busy`, `od_quota_cap`, or `od_quota_paused`, the dialog shows 「暫時無法讀取 OpenDesign」. **Fix:** keep `e.message` for these errors.
10. **`admin-console/public/assets/pages/od-login.js:160`** — Cleanup only runs on the dialog's `close` event. Route changes remove dialogs directly (`admin-console/public/assets/app.js:180`), so polling continues and the login stays open. A single-workspace approval can then connect in the background. **Fix:** in `schedule()`, treat a detached `d.el` as closed and call `abandon()`.
11. **`admin-console/src/upstream.js:427`** — `savePool` can remove a tier that accounts still use. Those accounts then display as Plus, and every edit, including an operator's note change, fails with 「此帳號池沒有這個方案」 (`:472`). Reproduced. **Fix:** reject removing a tier referenced by a non-deleted account.
12. **`admin-console/public/assets/pages/upstream.js:314`** — 刪除 appears for a pool with only archived accounts, but `deletePool` (`admin-console/src/upstream.js:451`) refuses because of archived or deleted accounts or cost history. Reproduced. **Fix:** expose whether the pool is referenced and hide the button when it is.
13. **`admin-console/public/assets/pages/upstream.js:459`** — 預計恢復 is shown on an active channel. New API keeps `other_info.reset_at` when a channel is re-enabled manually. **Fix:** show it only when `c.state !== "active"`.
14. **`internal/ops/od-channels/enable-kimi-model.py:160-170`** — `hosts` comes from the clones' current `base_url`. If a source's URL changes, its existing clone is skipped and keeps the old URL and key. Reproduced. **Fix:** always resync an existing clone; use `hosts` only to decide whether to create a new one.
15. **`internal/ops/od-channels/enable-kimi-model.py:75-94`** — A clone created while its source is manually disabled inherits `status=2` and `manual operation`. `follow_sources` (`:141`) only restores `SOURCE_OFF`, so the clone stays off after the source is enabled. Reproduced. **Fix:** when creating a clone of a disabled source, mark it `SOURCE_OFF`.
16. **`internal/ops/od-channels/od-channel-health-reaper.sh:132-151`** — The first update opens a SQLite write transaction that stays open through later probes of up to 45s each, blocking New API writes. **Fix:** commit after each channel, or collect updates and apply them at the end.
17. **`internal/ops/od-channels/od-channel-add.sh:193-197`** — A comma-separated `OD_GROUP` is written as one ability whose group is the whole string, so none of those groups can route to the channel. **Fix:** split on commas and insert one ability per group.
18. **`internal/ops/od-channels/od-channel-status.sh:37-44`** — The failover check counts Kimi clones, so one source plus its clone is reported as 「failover pool ready」. **Fix:** exclude `cd-kimi-%` tags from that count.

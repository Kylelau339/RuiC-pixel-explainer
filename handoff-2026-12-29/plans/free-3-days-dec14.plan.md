---
name: Free 3 days Dec 14–16 (re-arm API-134)
overview: "Reuse the existing timed free-API window (free-api-promo.json → GroupRatio=0 → auto restore). Re-arm for 2026-12-14 → 2026-12-16 Asia/Taipei with tighter boundary sync, abuse hardening from API-188/197/217, surgical LIVE overlay only. Plan-only — Kyle must approve before any LIVE touch."
todos:
  - id: kyle-approve
    content: "Kyle decides window start (now vs midnight Dec 14), rpm_enabled on/off, marketing copy, whether cacheHitFree stays independent; approve this plan before any LIVE edit"
    status: pending
  - id: config-window
    content: "Update store mirror + LIVE /opt/cachedeep/config/free-api-promo.json starts_at/ends_at/timezone/enabled; keep force_* null; do not invent new promo mechanism"
    status: pending
  - id: boundary-sync
    content: "Harden sidecar free-api-promo sync: arm precise setTimeout at starts_at and ends_at+1ms (plus ≤30s ticker backup) so stop lag is ms-class, not ≤30s as in Nov"
    status: pending
  - id: rpm-decision
    content: "If Kyle wants 階梯 RPM: set rpm_enabled true (tiers already in config). Else leave false. No change to New API ModelRequestRateLimit (API-169) options"
    status: pending
  - id: abuse-gates
    content: "Confirm LIVE denylist euploading.com + captcha/OTP/IP caps; revoke or pause high-value shared promos if still active; no new free group / no QuotaForNewUser bump"
    status: pending
  - id: marketing-fe
    content: "Optional 書面語 announce + free-days poster (already gated on promo.freeApi.active); surgical FE overlay only — never whole admin.js/server.js clobber"
    status: pending
  - id: verify-clock
    content: "Prove start/stop with CD_FREE_API_NOW (sidecar + proxy) before/after LIVE arm; post-stop audit GroupRatio≠0 and zero ongoing group_ratio=0 consumes"
    status: pending
  - id: rollback-kill
    content: "Document kill switch force_inactive/enabled:false and rollback to prior free-api-promo.json; ≤30s (or immediate timer) restore sell ratios"
    status: pending
---

# Free 3 days promo — Dec 14–16 2026 (plan only)

**Status:** awaiting Kyle approval. **Do not implement, merge, or touch LIVE** until approved.

## Assumptions (explicit)

| Item | Assumption | Why |
|------|------------|-----|
| **Start** | **Arm as soon as approved** (wall clock ≈ deploy moment on Mon 2026-12-14 Asia/Taipei), *or* if config is written earlier with `starts_at` in the past / `force_active` avoided — prefer setting `starts_at` to the arm instant with `+08:00` | Kyle: “assume start now”; Nov run used midnight — **Kyle must pick** (see Questions) |
| **End** | **2026-12-16 23:59:59 +08:00** inclusive (same inclusive-second semantics as API-134: active through that second; inactive from `ends_at + 1s`) | Matches prior promo + Kyle brief |
| **Timezone label** | Config `timezone: "Asia/Taipei"` (UTC+8). Prior used `Asia/Hong_Kong` — same offset; label only. Authority is **ISO offsets on `starts_at` / `ends_at`**, not client TZ headers | Kyle asked GMT+8 Asia/Taipei |
| **Mechanism** | **Reuse API-134/149** — no new free group, no new channel, no bonus wallet grant for the window | Existing SSOT already does zero customer cost via `GroupRatio` |
| **cacheHitFree** | **Leave alone** (still a separate launch promo via `CacheRatio=0` on hit input only) | Different product; docs warn not to confuse the two |
| **Welcome Deep / paid balances** | **Not clawed back** at stop. Tokens issued during promo keep working; after stop they burn **normal paid** ratios | Free window never lived in the token; it lived in live `GroupRatio` |
| **rpm_enabled** | Default proposal: **re-arm `true`** for abuse cost control during free window; New API chat RPM (API-169) stays as-is | Prior left `rpm_enabled: false` after Nov — Kyle decides |
| **Deploy** | Surgical config (+ small sidecar timer patch if approved) on VPS; **never** whole-file clobber of LIVE `admin.js` / opcpay `server.js` | `preferences.md` lock |

Proposed end instants:

- End inclusive: `2026-12-16T23:59:59+08:00` → `2026-12-16T15:59:59Z`
- First unpaid second: `2026-12-17T00:00:00+08:00`

## Prior art (reuse)

| Layer | Path / behavior |
|-------|-----------------|
| Config SSOT | `/opt/cachedeep/config/free-api-promo.json` · store `internal/config/free-api-promo.json` |
| Resolve | Sidecar `lib/free-api-promo.js` → `resolveFreeApiPromo()` (server clock; optional smoke `CD_FREE_API_NOW`) |
| Free cost | `syncNewApiGroupRatio` forces New API `GroupRatio` **default/standard/promo → 0** while active; restores peak/off-peak sell ratios when inactive |
| Ticker | `startFreeApiPromoSync` · `CD_FREE_API_SYNC_MS` default **30s** |
| Public flag | `GET /api/site-config` → `promo.freeApi.{active,starts_at,ends_at,timezone,rpm_*}` |
| RPM (optional) | `routing-proxy` `lib/free-api-rpm.js` + ledger `/opt/cachedeep/data/free-api-usage/ledger.json` — **request-time** window check |
| UI | Homepage free-days poster only when `promo.freeApi.active` (`internal/free-days-popup/`) |
| Docs | `docs/free-api-rpm-promo.md`, `docs/free-billing-abuse-check.md` |
| Live after Nov | Window ended; `active=false` / `reason=after_window`; GroupRatio restored; **1** residual `group_ratio=0` log at T+6s (ticker lag) then **0** |

**Not this promo:** welcome Deep (`welcome:<userId>`), shared redeem codes, invite 命中換存卡, `promo.cacheHitFree`.

## Design — auto start / auto stop

### Single source of truth

1. **Wall clock** = sidecar / VPS system time (UTC internally).
2. **Window** = `free-api-promo.json` `starts_at` / `ends_at` with explicit `+08:00`.
3. **Active?** = `resolveFreeApiPromo()` only (honors `enabled`, `force_inactive`, `force_active`). **No client Date, `TZ`, `X-Timezone`, or browser clock.**
4. **Customer cost** = New API billing formula `∝ … × group_ratio`. While free active, customer groups billed at **0**. After stop, same formula with restored sell ratios → **paid**.

UI / announce / poster are **followers** of `promo.freeApi.active`, not authorities.

### Enforcement map

| Gate | When | What |
|------|------|------|
| Sidecar resolve + `syncNewApiGroupRatio` | Boot + ticker + **proposed exact boundary timers** | Writes New API `GroupRatio` 0 ↔ sell ratios; mirrors `billing-override.json` |
| New API request billing | Every completion | Applies **current** `GroupRatio` (true billing time) |
| routing-proxy RPM | Each chat completion | Re-reads config (mtime cache); clamps only if window active **and** `rpm_enabled` |
| FE poster / announce | Page load / poll site-config | Display only |

### Gap from Nov (must close)

Nov stop relied on **≤30s ticker** → one free-cost request at `2026-11-26 00:00:06+08`.  

**Plan hardening (code, small):** in `startFreeApiPromoSync`, schedule one-shot timers for `starts_at - now` and `(ends_ms + 1) - now` that call `runFreeApiPromoSyncOnce({ force: true })`, keep ≤30s ticker as backup. Target: stop lag **milliseconds**, not tens of seconds. Still no trust of client time.

Optional: temporarily lower `CD_FREE_API_SYNC_MS` to 10s for the promo days (env only; no option clobber).

### In-flight at the boundary

| Case | Behavior |
|------|----------|
| Request **accepted** before end, stream finishes after end | May still log `group_ratio=0` for that in-flight call (New API stamps ratio at settle). Acceptable brief bleed; boundary timer minimizes new accepts after end |
| Request **accepted** after end | Must use restored GroupRatio → paid (or reject if wallet empty) |
| Tokens / keys | **Not revoked.** After stop they are normal paid keys |
| Free-window RPM ledger | Stops clamping outside window; historical ledger retained for audit |

### What “revoked at stop” means

| Lever | At stop |
|-------|---------|
| `GroupRatio` default/standard/promo | Restore from `pricing.json` peak/off-peak (live was ~0.25 / 0.225 off-peak style — whatever pricing sync says) |
| vip / svip | Untouched (never zeroed by free window) |
| API tokens | Keep working as paid |
| Welcome / redeem Deep | Remain; spend at paid rates |
| `promo.freeApi.active` | `false`, `reason=after_window` |
| Poster | Auto-hides (gated on active) |
| Shared promo codes | Unchanged unless Kyle chooses pause/revoke (abuse section) |
| No `free` user group left behind | Confirm no group remains at ratio 0 |

## Abuse hardening

| Threat | Plan |
|--------|------|
| Signup farm (`@euploading.com` etc.) | **Confirm LIVE** disposable denylist enabled (`docs/euploading-signup-farm.md` / prefs ban). Do not disable for promo |
| Captcha / OTP / IP caps | Keep API-164/217 Turnstile·拼圖, send/register IP limits, Gmail/+tag normalize — no relax |
| Invite-code farming | FEIYU6767 stays locked product rule; do **not** raise welcome above **1 Deep**; do not add window-only bonus Deep |
| Shared promo stacking | Prefer **revoke/pause** remaining high-value smoke codes if still active (API-197 residual). Redeem revoke = block new only (no clawback) — existing rule |
| Per-user burn while free | Re-arm **階梯 RPM** (`rpm_enabled: true`) unless Kyle declines; wallet still brake after stop |
| Per-IP / device | Rely on existing auth rate limits + captcha; optional post-stop audit of signup bursts by IP |
| Free balance past end | **No separate free balance** in this design — zero cost is GroupRatio. After restore, residual free **must** be impossible without ops `force_active` |
| Client clock / TZ / headers | Ignored for resolve; only `CD_FREE_API_NOW` for **smoke** — unset on LIVE |
| Race / double window | Single JSON file; atomic write; ticker re-asserts `GroupRatio=0` every tick while active (already) so peak/off-peak flip cannot reintroduce paid mid-window |
| Kill switch | `"force_inactive": true` **or** `"enabled": false` → ≤ one timer/tick to restore ratios; public active false |
| Monitoring | Watch `GET` health / admin free_api sync status; alert if `free_api_active` true after end or GroupRatio still 0 for customer groups |
| Post-stop audit (SQL/logs) | (1) New API option GroupRatio map — no customer group at 0; (2) consume logs after `ends_at+08` with `group_ratio=0` count → expect 0 (or ≤ in-flight); (3) site-config `promo.freeApi.active=false`; (4) new `@euploading.com` registers = 0; (5) unexpected shared-promo redeem spike |

## Rollout (surgical — never clobber LIVE)

1. **Approve plan** (this file).
2. **Backup** LIVE `free-api-promo.json` + note current `GroupRatio` option.
3. **Optional code:** boundary timers in sidecar `lib/free-api-promo.js` only — diff against LIVE `server.js`; if server.js already imports `startFreeApiPromoSync`, prefer **lib-only** overlay + container restart of sidecar **without** replacing whole `server.js` from a stale store mirror. Run `assert-admin-detectors-route.sh` if any `server.js` byte changes.
4. **Write config** (LIVE + store mirror): new `starts_at` / `ends_at` / `timezone: Asia/Taipei` / `enabled: true` / `force_*=safe` / rpm per Kyle.
5. **Verify resolve** before traffic: health / sync status `reason=in_window` (or `before_window` if start is future) and GroupRatio matches.
6. **FE (optional):** announcement 書面語 via existing `site.json` PUT (no reboot); poster already auto. Cache-bust only touched volt assets — never overwrite whole `admin.js`.
7. **Do not** compose-recreate casually; do not scp entire sidecar tree over LIVE.

### Tests / proof with simulated clock

| Proof | How |
|-------|-----|
| Before window | `CD_FREE_API_NOW=<starts_at-1s>` → `active=false`, GroupRatio paid |
| Inside | `CD_FREE_API_NOW` mid-window → `active=true`, GroupRatio 0; chat log `quota=0` / `group_ratio=0` |
| After | `CD_FREE_API_NOW=<ends_at+1s>` → restore; chat burns wallet; RPM clamp off |
| Kill | `force_inactive: true` → inactive without waiting for end |
| Unset | Remove `CD_FREE_API_NOW` on LIVE after smoke |

Prefer smoke against loopback / staging process; if forced on LIVE, keep override seconds-short and document.

### Rollback

1. `force_inactive: true` (fastest) **or** restore backup JSON with past `ends_at`.
2. Confirm sync `free_api_active=false` and GroupRatio paid.
3. Revert timer patch only if it misbehaves (lib overlay rollback).
4. FE announce off via site-config if needed.

## Marketing copy (書面語, short — only if relevant)

Poster already exists; gate unchanged. If announce bar should mention the window (not cache-hit):

- **zh:** 「三日免費 API 優惠進行中（至 12 月 16 日 23:59，臺北時間）；結束後恢復正常計費。」
- **en:** "Free API through 16 Dec 23:59 Taipei time; normal billing resumes after."

Keep distinct from 「命中完全不計費」. No Cantonese. No admin/ops footnotes on public UI.

## Out of scope

- Implementing before Kyle approval  
- Merging / touching LIVE in this plan turn  
- Clawback of welcome/redeem Deep  
- Changing base `model_ratio` / permanently rewriting sell pricing  
- New disposable-email product work beyond confirming denylist on  
- Turning off `cacheHitFree` unless Kyle asks  

## Questions Kyle must decide

1. **Start:** arm **immediately on approve**, or **2026-12-14 00:00:00+08** (already partly elapsed), or a specific later `starts_at`?
2. **`rpm_enabled`:** `true` (recommended during free) or keep `false`?
3. **Marketing:** update announce bar 書面語, or poster-only silence beyond existing free-days UI?
4. **Shared codes:** revoke/pause residual smoke promos for the window, or leave Admin as-is?
5. **Boundary timer patch:** approve small sidecar lib change, or config-only re-arm accepting ≤30s stop lag like Nov?
6. **cacheHitFree:** leave on (assumed) or schedule any change?

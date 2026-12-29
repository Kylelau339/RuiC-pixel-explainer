---
cursor:
  subagentId: "bc-db80f7f2-52c7-5619-bd5e-735a0186872f"
---

# Merge all open PRs — 2026-12-08 (Asia/Taipei)

Repo: `Kylelau339/RuiC-pixel-explainer`  
Method: `gh pr merge <n> --merge` (merge commits; repo allows merge/squash/rebase)  
Auth: `gh` as `cursor`  
Final `main` HEAD: `cab7cdac9fda001a68c52fe97d58d5242c6dc232`  
Open PRs after run: **none**  
LIVE VPS: not touched (git merge only)

## Results

| PR # | Title | Result | SHA | Notes |
|------|-------|--------|-----|-------|
| 21 | Hide eco model from customer-facing APIs | merged | `0ad57c58f26720a0a8e220b222aa7bc3c81e72f3` | clean merge |
| 22 | API-228 insufficient_quota | merged | `a569a36d886081974a5b81f2ec93b32b4de1d6ed` | clean merge |
| 23 | Admin OD concurrency detectors | merged | `d3ca21ac8060e246d463d2d10399e22c34fa4cd3` | clean merge |
| 24 | API-232 debug prefix | merged | `19839b1e73cdc36399069c38f1658ced982c6c05` | conflict: kept API-232 + eco scrub / public-model on heavy relay |
| 25 | Admin cache hit ratio day/week | merged | `98785b3ddd58805e3bf4f68f16a0c16f469d4b82` | conflict: kept day/week hit-rate tile + OD detectors panel; pin `admin.js?v=api233` |
| 26 | Packs Stripe HKD WeChat | merged | `57ed434160f7959c468cef6161ec9cdaadc392dd` | conflict: HKD×7.8 locknote + search shown count |
| 27 | OD dual-account failover | merged | `b90ebae1e8eb1546d1b5afe26d9ea237a394621b` | conflict: kept API-235 retry, `upstream_channels` detectors, `/detectors`, `api235c` eco scrub |
| 28 | Console pin api235c | merged | `45ae2514ff2fb0a4e0ea6dd2cbba3ab19e89cdc4` | conflict: pin `console-app.js?v=api235c` |
| 29 | Overview charts quota_data | merged | `cf1996421399bd36c9b85924ef7d9681b1cffe9b` | conflict: kept `dailyStats`/`fetchSelfQuotaData`, pin `api238c`, eco scrub |
| 30 | Homepage price logos | merged | `2b897a691734a06b86fdbc5ced3c09c2d5990ca3` | clean merge |
| 33 | Restore OD / upstream detectors | merged | `1055b77fd77280cd6128d8d538bb8f18d2dd11c5` | conflict: preferred detectors restore + assert script; `/detectors` kept |
| 34 | Usage board user column | merged | `4844e51b080514554e019b04bbd9801bc3d26698` | conflict: kept `/admin/usage` + `/detectors` + assert covering both; MAIN `ratiosKnown` hit billing |
| 35 | euploading denylist | merged | `5a51699d3d23050a9f8f0912fff051aa431b03a7` | clean merge |
| 36 | Invitee top-up inviter gate | merged | `cab7cdac9fda001a68c52fe97d58d5242c6dc232` | clean merge |

**Merged: 14 / 14** · **Skipped: 0** · **Failed: 0**

## LIVE Admin must-keeps verified on `main`

- `GET` admin detectors: `adminPath === "/detectors"` + `buildAdminDetectors` in `opcpay-sidecar/server.js`
- Admin usage board: `pathname === "/admin/usage"` + `buildAdminUsageBoard`
- Assert: `opcpay-sidecar/scripts/assert-admin-detectors-route.sh` checks detectors **and** `/admin/usage` (also probes `/api/pay/admin/usage` for non-404)
- `@euploading.com` denylist + register gate present (`disposable-email.js`, register paths)
- Invitee gate / `pickInviterAfterResolve` present in `invite-qualify.js`

## Links

- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/21
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/22
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/23
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/24
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/25
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/26
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/27
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/28
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/29
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/30
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/33
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/34
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/35
- https://github.com/Kylelau339/RuiC-pixel-explainer/pull/36

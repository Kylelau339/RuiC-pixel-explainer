---
cursor:
  subagentId: "bc-e94c703a-3036-58e6-8e73-9a86f2db7468"
---

# OPCPay sidecar lib backfill (2026-12-08)

**Goal:** Put Live-only `opcpay-sidecar/lib/` modules into GitHub so Kyle’s local clone can boot the sidecar.  
**Branch:** `cursor/sidecar-lib-backfill-7468`  
**Base:** `main` @ `74ea2fe` (after #39/#40 merges)  
**PR:** https://github.com/Kylelau339/RuiC-pixel-explainer/pull/41  

**Source:** Project store mirror `/cursor/stores/self/internal/opcpay-sidecar/lib/` (Live audit mirror from drift doc). VPS SSH `root@83.229.125.201` Permission denied (no worker deploy key) — read-only pull skipped; no Live write.

## Files added (20)

| File | Why |
|------|-----|
| `admin-gate.js` | imported by `server.js` |
| `captcha-grant.js` | imported by `server.js` |
| `cn-holidays.js` | imported by `pricing.js` |
| `email-change.js` | imported by `server.js` |
| `env.js` | imported by `server.js` (`bootEnv`) |
| `ext-bind.js` | imported by `server.js` |
| `free-card-billing.js` | imported by `server.js` |
| `invite-ladder.js` | imported by `server.js` |
| `invite-risk.js` | imported by `invite-ladder.js` / `invite-qualify.js` |
| `invitee-topup-reward.js` | Live module (smoke/scripts + Live path); absent from github |
| `otp-cooldown.js` | imported by `server.js` |
| `pricing.js` | imported by `server.js` |
| `promo.js` | imported by `server.js` |
| `providers.js` | imported by `server.js` |
| `providers-vision.js` | imported by `server.js` |
| `resend-mail.js` | imported by `server.js` |
| `signup-invite.js` | imported by `server.js` |
| `slide-captcha.js` | imported by `server.js` |
| `turnstile.js` | imported by `server.js` |
| `user-usage.js` | imported by `server.js` |

## Intentionally skipped

- Any overwrite of already-tracked libs (`store.js`, `stripe.js`, `finance.js`, …)
- Live `server.js` patches (beyond what #40 already merged)
- Stripe HKD / Live-behind `store.js`
- routing-proxy `enforcePublicModelBody` (repo ahead)
- `admin.js` / `admin.html` / frontend Live overlays

## Checks run

- Secret scrub: no hardcoded keys/tokens in the 20 files
- Import smoke: all 20 modules load under `node --input-type=module`
- Unit: `admin-detectors.test.mjs`, `admin-usage-board.test.mjs`, `route-mix-hit.test.mjs` OK
- Static detectors/usage assert greps OK (live HTTP assert skipped off-VPS)

## Bugbot note

Bugbot posted 8 findings on pre-existing Live runtime code (`ext-bind`, `promo`, `pricing`, `free-card-billing`, `invitee-topup-reward`). Not fixed in this PR — scope was additive backfill only (mirror Live → git). Approval Agent check concluded **success** with a non-blocking “human review” comment; Security success; Bugbot neutral.

## Merge / tip

- Open PR count at start of this task: **0** (#39/#40 already merged)
- Final status: **MERGED** [#41](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/41) @ 2026-12-08 17:41 Asia/Hong_Kong
- Open PR count after merge: **0**
- `main` tip SHA: `b09b3bf287bb80723e5886c6c186d5733a16f81d`

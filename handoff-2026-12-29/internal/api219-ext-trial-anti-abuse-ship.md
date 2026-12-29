---
cursor:
  subagentId: "bc-889e4609-ef75-5e48-ab6d-1c83b6361c00"
---

# Ship: API-219 — Ext trial anti-abuse (P0 #6)

Updated: 2026-11-28 (Asia/Taipei) · **LIVE** · `anti_abuse: api219`

## Problem

`POST /api/ext/trial/claim` treated client `device_id` as grant identity. Soft-fp cap was skippable when omitted. With forgeable/rotating client IP headers, farms could mint unlimited 1 Deep trials.

## Fix (trial libs only)

| Piece | Change |
|-------|--------|
| `lib/ext-trial-abuse.js` | Trusted abuse IP (`X-CD-Client-IP` / CF peer check); always-on server soft-fp; claim token mint |
| `lib/ext-trial.js` | IP + soft-fp day caps always; `fp_owners` / `device_aliases` so `device_id` is display-only; prefer account when access/bind token present |
| Final deploy | **Did not rewrite `server.js`**; **did not touch `slide-captcha.js`** |

## Live proof (VPS `127.0.0.1:8790`)

Same `X-CD-Client-IP=203.0.113.219`, 10 device_ids + distinct soft_fp:

- Claims 1–5 → `200 claimed`
- Claims 6–10 → `429 ip_claim_rate_limited`
- Same soft_fp + 3 device_ids → 1 claimed + 2 already (shared ledger)
- `access_token` present → `prefer_account: true` (no mint)

## Marker

`/opt/cachedeep/config/API219-EXT-TRIAL-ANTI-ABUSE.txt`

## Local smoke

`opcpay-sidecar/scripts/smoke-ext-trial-api219.mjs` → pass

## Follow-up (Bugbot header align)

`trialAbuseIp` now mirrors signup `geo.js` / live Caddy:

1. `X-CD-Client-IP`
2. server `input.ip` (`clientIp(req)`)
3. `X-CD-Remote-IP` peer fallback  
Ignores forgeable CF/XFF and dead `x-cd-remote-host`.

**Forge proof (VPS → Caddy 127.0.0.1):** forged CF / X-CD-Client-IP / X-CD-Remote-Host across 10 claims → 5 mint + 5 `ip_claim_rate_limited`.

## Residual

Determined multi-IP / multi-UA farms still possible (soft caps). Account bind path remains the post-trial path per prefs.

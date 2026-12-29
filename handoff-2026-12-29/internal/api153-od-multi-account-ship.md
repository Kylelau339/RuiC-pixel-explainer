---
cursor:
  subagentId: "bc-22e7420a-9e7e-5455-ba64-f93676d305e1"
---

# Ship: API-153 — Multi OD account routing / failover

**Verdict: MVP live — `enabled_channels=2`; failover smoke passed; channel 1 restored.**

Date: 2026-11-24 (Asia/Taipei)

## Live inspect (no secrets logged)

| Item | Result |
|------|--------|
| Host | `root@83.229.125.201` |
| Secret | `/opt/cachedeep/secrets/od-inference-2.env` exists, mode **600**, `OD_INFERENCE_KEY` present (len 39, prefix `sk-…` only) |
| New API channels | **2** enabled: `id=1` 進階自訂; `id=2` `OD Go Plus #2` (`tag=od-plus-2`) |
| Models | both: `deepseek-v4.1-flash`, `deepseek-v4.1-flash-eco` |
| Base URL | `https://amr-link.open-design.ai` |
| Multi-key | both `is_multi_key=false` |
| Priority / weight | both `0` / `0` (equal → load split until tuned) |
| Abilities | 4 rows (flash+eco × ch1+ch2) |
| `providers.json` | still 1 snapshot (`od-plus-1`) — optional Admin row for #2 |
| routing-proxy | Flash/Eco rewrite only |

## What ran this turn

1. Confirmed secret meta (no key value printed); quoted `OD_CHANNEL_NAME` in-place (was unquoted → broke bash `source`).
2. Hardened `od-channel-add.sh` to parse env without `source` (spaces-safe); redeployed to `/opt/cachedeep/scripts/`.
3. Ran `od-channel-add.sh 2` → channel_id=2; DB backup `/opt/cachedeep/backups/api153-od-multi-20261124T114643Z`.
4. Failover smoke (backup `/opt/cachedeep/backups/api153-failover-smoke-20261124T114753Z`):
   - **A** both enabled → `POST https://api.cachedeep.com/v1/chat/completions` HTTP **200**; log `channel_id=2` eco.
   - **B/C** set channel 1 `status=2` + abilities disabled → restart New API → short + complex prompts HTTP **200**; logs **only `channel_id=2`** (eco + flash).
   - **D** restored channel 1 + abilities → healthy; both channels `status=1`; smoke HTTP **200**.

## Delivered (cumulative)

- Plan: `docs/od-multi-account-routing.md` (stage 0–1 **Done**)
- Ops: `internal/ops/od-channels/` ↔ VPS `/opt/cachedeep/scripts/od-channel-{status,add}.sh`
- Admin clarifier: `docs/admin-providers.md`
- Untouched: Free RPM, Admin 429 (API-152), public model id, eco internal, no Control Key / scrape / invented keys

## Kyle optional checks

1. **Priority:** set channel 1 higher priority if you want primary/backup instead of equal split (both currently 0).
2. **Admin Providers:** optional `od-plus-2` snapshot row for Coding Plan % visibility (not the traffic key).
3. **Sticky / affinity:** next stage — equal-weight multi-channel can dilute prefix cache; enable New API channel affinity or proxy sticky (see plan stage 2 + `docs/cache-hit-improvement-plan.md`).
4. Confirm OD #2 Coding Plan window/credits in OD console (ops only).

## Risk note

Prefer **N channels** (done) over single-channel multi-key polling. Next lever is affinity/sticky so hit% does not erode under load split.

---
cursor:
  subagentId: "bc-08ca641b-c9b2-5aad-bc36-d0e1b4581e92"
---

# Ship: API-188 — euploading.com signup farm

Updated: 2026-12-05 (Asia/Taipei) · contain **LIVE** · denylist **RE-ENABLED** (see `api188-euploading-denylist-reenable-ship.md`)

## Done

1. **Audit** — 14 `@euploading.com`; 12≈16.50 Deep; probe 1.50; IP `36.22.251.190`; inviter_id=77 on 8.
2. **Contain (kept)** — all 14 `status=2`, `quota=0`; tokens disabled. No delete; uid 77 untouched. Backup `…/backups/api188-euploading-20261127-235604/`.
3. **Domain denylist** — briefly live, then **reverted** per Kyle「no need block」:
   - `server.js` restored to pre-gate bak (`04b12f2c…`)
   - config `enabled: false`; module kept unused
   - Smoke: euploading send → `missing_captcha` (not disposable 403)
4. **16.50** — `1.5 welcome + FEIYU666 + KYLE108 + CD108LIVE` (5 each).
5. **524 caused by API-188?** **No** — see evidence below.

## CF 524 investigation

| Check | Result |
|-------|--------|
| Sidecar recreate | 2026-11-27 **23:58:20–36Z** (~16s). New API/Caddy/routing not restarted. |
| Caddy 23:57–00:05Z | **0** events; **0** req duration ≥90s/24h |
| CF Analytics day | **`total524 = 0`**; hour 23Z = 200/204/304/403 only (no 5xx) |
| Day 502s | 65 total, hours **04/12/13/14/19Z** — **not** deploy hour |
| Brief restart effect | Would be short **502** on pay/auth, not CF **524** |

No fix required for 524 from this change (none attributable). Revert recreate ~00:51Z also ~11s; denylist off confirmed.

## Overlay

| Piece | Path |
|-------|------|
| Stamp | `/opt/cachedeep/config/API188-EUPLOADING-FARM.txt` |
| Config | `/opt/cachedeep/config/disposable-email-domains.json` (`enabled: false`) |
| Sidecar bak | `/opt/cachedeep/backups/api188-sidecar-20261127-235756/` |
| Docs | `docs/euploading-signup-farm.md` |

## Still open (optional)

- uid **77** Outlook inviter
- Revoke smoke shared promos

## No PR

Store + VPS overlay only (not `RuiC-pixel-explainer`).

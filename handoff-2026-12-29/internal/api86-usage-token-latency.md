---
cursor:
  subagentId: "bc-313f5d50-aa2d-5b9c-9370-d0a4a1341055"
---

# API-86 Usage board — Token detail + latency bands

Updated: 2026-11-17 (UTC) · **SHIPPED** (Kyle bands ≤25 / 26–50 / >50; chip `免費`)

## Plan todos (report only — plan file not edited)

| id | Status | Notes |
|----|--------|-------|
| token-cell | done | Two-line `{prompt} / {completion}` + muted `快取↓ N` when cache>0; header「Token」 |
| latency-bands | done | **Kyle latest:** ≤25s green, 26–50s yellow, >50s red (replaced plan 8/20 and interim ≤15) |
| deploy-shots | done | Full FE stamp + refreshed `usage-token-latency-*.png` |

## UI

### Token
- Line 1: thousands-separated `prompt / completion`
- Line 2 (muted): `快取↓ {cacheTokens}` only when `cacheTokens > 0`
- Fields from existing `mapLogToUsageRow` (`promptTokens`, `completionTokens`, `cacheTokens`)

### Latency (Kyle latest)
Keep seconds (`X.X 秒` / `N 秒`). Left bar + text:

| Band | Class | Threshold |
|------|--------|-----------|
| Green | `is-lat-ok` | `latencyMs <= 25000` (0–25s inclusive) |
| Yellow | `is-lat-warn` | `latencyMs > 25000 && <= 50000` (26–50s) |
| Red | `is-lat-bad` | `latencyMs > 50000` |

Warn color yellow (`#c9a227` bar / `#a88912` text). KPI「平均延遲」same helper/classes.

### TTFT / 首字
Skipped. Live `other.frt` exists on some rows (often `-1000`). MVP total 耗時 only.

## Ship

| Item | Value |
|------|-------|
| Stamp | **`frontend-next-20261117-074152-api86d`** |
| Symlink | `/opt/cachedeep/frontend-live` → that stamp |
| Method | Full Next `out/` via `deploy-vps.sh` (**27** `volt/` — not partial) |
| Cache-bust | `?v=api86-04` on `console-app.js` / `console-api.js` / `console.css` |
| Prior | `…-073612-api86c` (≤25s bands) superseded |

### Free-hit chip copy
Visible `.cd-free-chip` text: `免計` → **`免費`** (e.g. `<s>0.0040 Deep</s> 免費 / 0 Deep`). Title aligned. Invite「免計卡」copy unchanged. No dict entry for this chip.

## Smoke / verification

| Check | Result |
|-------|--------|
| Origin JS | `n <= 25000` / `n <= 50000` + `${struck}免費 /` in `console-app.js?v=api86-04` |
| Live sample | **26 秒** → yellow; **23 秒** (and below) → green |
| Free chip | `<s>0.0040 Deep</s> 免費 / 0 Deep` (no `免計 /` in bundle) |
| Token | e.g. `119,257 / 3,372` + `快取↓ 116,480` |
| KPI | `11 秒` + `is-lat-ok` |
| Red | no >50s rows in current Flash sample |

## Screenshots

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-token-latency-free-chip.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-token-latency-table.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-token-latency-closeup.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/console/usage-token-latency-overview.png`

Also `/opt/cursor/artifacts/media/console/`.

## Files

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console-app.js`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/volt/console.css`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/console.html`
- Ported to `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/public/volt/*`

No secrets. Store + VPS only (no GitHub PR).

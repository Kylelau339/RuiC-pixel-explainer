---
cursor:
  subagentId: "bc-39883c7d-0990-56ef-accd-b5c31f1991e8"
---

# API-73 — Alipay「確認中」30m poll TTL

Updated: 2026-11-17 (UTC) · **SHIPPED**

## TTL (Kyle override)

| Knob | Value |
|------|------:|
| Customer poll / UI / pending-purchases | **30 minutes** (`1_800_000` ms) |
| Poll interval | ≥15s |
| Order label after TTL | **已逾時** (`expired`) |
| settle-recover late PAID | **24 hours** |

Copy (書面語):「付款確認已逾時。請重新整理頁面；若已完成付款，請聯絡客服協助入帳。」— does **not** claim unpaid.

## Changes

### Frontend (`internal/frontend-template/` → `cachedeep-web/public/volt`)

- `volt/console-payments.js` — `OPC_CONFIRM_TTL_MS`, `OPC_CONFIRM_TIMEOUT_MSG`, `orderStatusLabel.expired = 已逾時`
- `volt/console-app.js` — `expireOpcConfirmPoll`; `startOpcPoll` stops after 30m from `createdAt`; clears sessionStorage; ages local pending → `expired`; sync skips stale server pending
- `volt/console.css` — `.cd-status--expired`
- `console.html` cache-bust `?v=api73-01`

### Sidecar (`internal/opcpay-sidecar/`)

- `lib/store.js` — `CONFIRM_UI_TTL_MS=30m`, `SETTLE_RECOVER_MAX_AGE_MS=24h`, `intentWithinAge`, age filter on `listUnsettledIntentsForUser`
- `lib/settle-recover.js` — only recovers intents within 24h
- `server.js` — `GET /pending-purchases` returns `confirm_ttl_ms` and age-capped list

### Docs

- `docs/opcpay-integration.md` — Confirmation TTL section

## Deploy

| Target | Stamp / note |
|--------|----------------|
| Frontend | `/opt/cachedeep/frontend-next-20261117-001512-api73` ← `frontend-live` |
| Sidecar | rebuilt/recreated; container has `CONFIRM_UI_TTL_MS = 30 * 60 * 1000` |
| Live FE | `https://cachedeep.com/console/` → `console-app.js?v=api73-01` |

## Smoke

- Node assert: FE/sidecar TTL = 30m; 29m show / 31m hide; recover 23h ok / 25h no
- Container: same age filter
- Live curl: payments + app JS contain 30m + `expireOpcConfirmPoll`
- Screenshot smoke page: poll_stop_assert=true

## Screenshots

| File |
|------|
| `/cursor/stores/self/media/console/confirm-timeout-orders.png` |
| `/cursor/stores/self/media/console/confirm-timeout-status.png` |

## Note

No git app repo — store + VPS only. Avoided unrelated API-keys CSS; only payments/poll/sidecar + minimal expired status style.

---
cursor:
  subagentId: "bc-030918d3-7d1a-5434-8f73-87f56aafe309"
---

# Ship: API-110 — scrub OPCPay + operator footnotes from public docs

Updated: 2026-11-18 (UTC) · **COMPLETE** (scrub2)

## Goal

Public docs/console/landing: **zero** admin/ops footnotes. Scrub OPCPay Fee/Poll/Health **and** the full OPCPay ops blurb (`transactionQuery` / poll / PAID / 碳基圈). Scrub「Kyle 每月覆核／非即時匯率」and EN equivalents. Keep `CNY_PER_DEEP = 0.67` without operator FX asides.

## Before → after

| Surface | Before | After |
|---------|--------|-------|
| `#pay` Fee/Poll/Health `<dl>` | JSAPI / poll endpoint / health path | **Removed** (scrub1) |
| `docs.pay.body` | Full Alipay flow + `transactionQuery` / PAID ops blurb | **Minimal:**「可在控制台用支付寶儲值 Deep。」 / `Top up Deep in the console with Alipay.` |
| `docs.deep.body` | `0.67 CNY = 1 Deep` +（Kyle 每月覆核，非即時匯率） | **`0.67 CNY = 1 Deep` only** (no Kyle / FX footnote) |
| CTAs | 開啟控制台 / 服務狀態 | **Kept** |
| Admin Finance fee copy | OPCPay 1%… | **Kept** (admin-only) |
| `GET /api/pay/health` | Live | **Kept** |

## Prefs

`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/preferences.md`

- Deep credit: keep **`CNY_PER_DEEP = 0.67`**; rate review **internal only** — never show Kyle/FX footnotes on public UI.
- No-admin-notes: also bans OPCPay ops blurbs + operator FX footnotes.

## Source

- `internal/frontend-template/docs.html`
- `internal/frontend-template/volt/dictionaries.js` (en / zh-Hant / zh-Hans)
- `internal/frontend-template/volt/overlay.js` — `dictionaries.js?v=api110-02` cache-bust
- Port mirrors under `internal/cachedeep-web/` (`out/docs/*`, `out/volt/*`, `public/volt/*`, `lib/generated/docs.json`)

## Live

| Item | Value |
|------|-------|
| Mounted stamp | **`frontend-next-20261118-052440-api104scrub3`** (in-place; no new stamp / no symlink flip) |
| Marker | `cachedeep-web next-export … api110-opcpay-scrub2` |
| Synced | `docs/index.html` + flight `*.txt`, `volt/dictionaries.js`, `volt/overlay.js` (+ public HTML overlay `?v=api110-02` bump) |
| Caddy | **`caddy reload` only** |
| CF purge | zone `ed36135ee4a3f99f9b86459dde0d0558` — `/docs` + `/volt/` files + prefixes |

## Proof

| Check | Result |
|-------|--------|
| Live `#pay` | short Alipay line only; no `transactionQuery` / poll / PAID / 碳基圈 |
| Live `#deep` | `0.67 CNY = 1 Deep` — **no** Kyle / 每月覆核 / not live FX |
| Edge `dictionaries.js?v=api110-02` | scrubbed bodies |
| Before | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/api110-opcpay-before.png` |
| After (scrub2) | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/docs/api110-opcpay-after.png` |

## Out of scope

- Store ops docs (`docs/deep-credit.md`, `docs/finance-opcpay.md`, etc.) may still mention Kyle review internally
- Code comments in `currency.js` / console JS — not public UI
- Admin panels unchanged
- No GitHub PR (store → VPS only)

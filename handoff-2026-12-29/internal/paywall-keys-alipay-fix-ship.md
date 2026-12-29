---
cursor:
  subagentId: "bc-9ea6c8a3-141e-5c9a-b020-8632dd3270ef"
---

# Ship: Paywall + Keys + Alipay fix

Updated: 2026-11-16 (UTC) · **COMPLETE**

## What shipped

| Piece | Behavior |
|-------|----------|
| Alipay | In-console **付款 modal** with offline QR (`purchase_url` / `purchase_qr_code`). Never `window.open(alipays://)` / current-tab navigate (desktop black screen). Mobile may deep-link; HTTPS「開啟付款頁」+「在支付寶打開」+ copy. |
| Packs | Richer tiles: Deep + ¥ + ¥/Deep hint; **推薦** on 100; **量大更省** on 1000; hover motion. |
| API 金鑰 | Two-column composer + empty-state CTA (`建立第一枚金鑰`). |
| 邀請 | Share-first hero (no Admin jargon); code/link + copy; friends + free-card shelf; invite URL `/console?invite=…`. |
| Sidecar | Default callback `/console?tab=credits&pay=return`; persist/return `purchase_qr_code`. |

## Proof

| File | Shows |
|------|--------|
| `/cursor/stores/self/media/frontend/paywall-packs-rich.png` | Pack grid (¥/Deep, badges) |
| `/cursor/stores/self/media/frontend/paywall-packs-selected.png` | 100 Deep selected → pay step |
| `/cursor/stores/self/media/frontend/paywall-alipay-modal.png` | QR modal; stays on `/console/` |
| `/cursor/stores/self/media/frontend/keys-redesign.png` | Keys composer + empty CTA |
| `/cursor/stores/self/media/frontend/invite-redesign.png` | Invite share hero |

Live: `https://cachedeep.com/console/#credits` · cache-bust `?v=paywall-keys-01`

Modal proof: Playwright opened QR modal with sample `alipays://` entry; page stayed on `/console/` (`modalOpen` + `hasQr`).

## Deploy

| Target | Stamp / note |
|--------|----------------|
| Frontend | `/opt/cachedeep/frontend-next-20261116-115052` ← `frontend-live` |
| Sidecar | `cachedeep-opcpay` rebuilt (server.js callback + QR guidance) |
| Build | template → `/tmp/cachedeep-web` Next export → `deploy-vps.sh` |

## Source

- `internal/frontend-template/console.html`
- `internal/frontend-template/volt/console-app.js`
- `internal/frontend-template/volt/console.css`
- `internal/frontend-template/volt/console-payments.js`
- `internal/frontend-template/volt/qr-lite.js` + `qrcode-generator.js`
- `internal/opcpay-sidecar/server.js`
- `docs/opcpay-integration.md`

## Tasks

- API-53 Credits paywall redesign — Alipay black screen + richer packs done
- API-54 Invite and API Keys redesign — visuals shipped

## Out of scope

Live Stripe Checkout; real Alipay charge in this run (modal path verified without spending). No GitHub repo on this Project — store + VPS only (no PR).

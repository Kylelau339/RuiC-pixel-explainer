---
cursor:
  subagentId: "bc-8a817480-3fe9-5d79-8118-68bf56040b2a"
---

# Ship: Credits paywall redesign

Updated: 2026-11-16 (UTC) · **COMPLETE**

## What shipped

Console **餘額** is a pack-first paywall (not an admin ops panel).

| Piece | Behavior |
|-------|----------|
| Flow | Select Deep pack → choose payment → pay |
| Packs | Live OPCPay product SKUs: 30 / 50 / 100 / 500 / 1000 Deep (¥20 / 33.5 / 66 / 330 / 665) |
| OPCPay | 支付寶 live — CTA `前往支付寶付款 · ¥…` |
| Stripe | **Coming soon**, disabled |
| Redeem | Kept, compact under pay step (`有兌換碼？`) |
| Removed | 管理員儲值 +50 · Stripe Checkout stub · OPCPay ops notes / docs link |
| Session chip | `已登入 … API …` (+ topbar chip) auto-hides ~4s; click dismisses |
| Copy | Formal zh-Hant; title **餘額與儲值** |

## Proof

| File | Shows |
|------|--------|
| `/cursor/stores/self/media/frontend/credits-paywall-packs.png` | Pack grid + redeem + no admin/Stripe stub |
| `/cursor/stores/self/media/frontend/credits-paywall-payment.png` | 100 Deep selected → 支付寶 selected · Stripe Coming soon · CTA |
| `/cursor/stores/self/media/frontend/credits-paywall-chip-hidden.png` | Session status banner gone after ~4s |

Live: `https://cachedeep.com/console/#credits` · cache-bust `?v=credits-paywall-01`

## Deploy

| Target | Stamp / note |
|--------|----------------|
| Frontend | `/opt/cachedeep/frontend-next-20261116-112457` ← `frontend-live` |
| Build | `internal/cachedeep-web` port-from-template → Next export → `deploy-vps.sh` |

## Source

- `internal/frontend-template/console.html`
- `internal/frontend-template/volt/console-app.js`
- `internal/frontend-template/volt/console.css`
- `internal/frontend-template/volt/console-payments.js` (status labels softened)
- `internal/frontend-template/volt/dictionaries.js` (`console.creditsTitle`)

## Out of scope

Live Stripe Checkout; Deep pack CNY price changes. No GitHub repo on this Project — store + VPS only (no PR).

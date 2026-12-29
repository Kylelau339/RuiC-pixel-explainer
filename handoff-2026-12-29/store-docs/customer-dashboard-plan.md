# CacheDeep Customer dashboard (user console)

> Durable copy of the approved plan. Do not treat the `artifacts/plans/` file as the source of truth after this doc exists.

## Status

**Live on VPS (`https://cachedeep.com/console.html`).** Landing craft (grid, lime `#c4f041`, pill nav, force light, zh-Hant default). Public model `deepseek-v4.1-flash` only.

| Area | State |
|------|-------|
| Auth / keys / balance | **Live** New API |
| OPCPay Deep top-up | **Live** sidecar (real Alipay charge still needs Kyle once) |
| Invite free cards | **Live** entitlements + activate + post-credit job |
| Redeem codes | Mock |
| Stripe Checkout | Stub |
| Inbox badge | Stub |
| Usage charts | Live shape; empty until real logs |

Related:

- [`admin-dashboard-plan.md`](./admin-dashboard-plan.md) — Admin UI + BFF (sibling ownership)
- [`admin-openapi.yaml`](./admin-openapi.yaml) — shared BFF contracts (inbox, announcements, invite program)
- [`frontend-status.md`](./frontend-status.md)
- [`roadmap.md`](./roadmap.md)

## Ownership

| Surface | Owner |
|---------|-------|
| `console.html`, `volt/console.css`, `volt/console-app.js`, `volt/console-auth.js`, `volt/console-payments.js` | Customer console worker |
| `internal/auth/` (Resend + Turnstile scaffolds) | Customer console worker |
| `admin.html`, `volt/admin.*`, `internal/admin-bff/` | Admin sibling |
| Shared contracts | Document here + OpenAPI; merge carefully if both touch console |

## Auth (locked)

- **Single panel:** Login ↔ Sign up ↔ Forgot ↔ Verify with animated crossfade (not side-by-side).
- **Login:** Username + Password + show/hide eye; links to signup / forgot.
- **Sign up:** Email, Username, Password, Confirm; optional **推介碼** (before captcha); 3-level strength (min letters+digits; strong +upper+symbol).
- **Referral / 推介碼:** Optional field; prefill from `?invite=`; empty = OK. Non-empty must match a mock invite code (e.g. demo `CD-DEMO` or another user’s code) or signup fails with inline error — no account created. Invite tab + share link remain.
- **Email verify:** Resend scaffold (`RESEND_API_KEY`, mock if missing). Unverified → no API keys / redeem.
- **CAPTCHA:** Cloudflare Turnstile scaffold (sitekey placeholder) on login/signup/forgot + client rate-limit stub.
- **Forgot:** Email → Resend password-reset scaffold.
- **Left promo:** Black column; rotate ~5s through 3–4 variants; pause on hover.
- **Mail preference:** Transactional email via **Resend** (not Gmail OAuth).

## Decisions locked

- **Invite reward:** invitee registers **and** first top-up ≥ **$5 USD** → grant current Admin-selected reward. Default **命中換存 3 日免計卡**, or **5% recharge rebate**. Admin picks **one** active type; history frozen (switches do not rewrite past grants).
- **命中換存卡 shelf life:** unused card expires **~6 months** from grant. Activate → **3 consecutive days** cache-hit free; then ends. Expired unused cards cannot activate.
- **Entry popup:** Admin **announcement / campaign modal** only (no ad SDK).
- **Payments Now:** redeem codes + admin/manual credit. **Stripe scaffold** (Open SaaS–style checkout/webhook stubs). **OPCPay / 积分包** adapter ([ai6666.com/opcpay](https://ai6666.com/opcpay/), [docs](https://ai6666.com/opcpay/docs/)) — framework first, not full go-live.
- **Usage highlight:** when free card applies, cache-hit cost column shows lime chip **免計 / $0** (strikethrough list $0.003).
- **SVG:** `media/rewards/cache-hit-free-3d.svg` (+ wordmark) — Deep stack / lime / black.
- **Console craft (2026-11-15):** Soft panels (~28px radius like auth); Caveat kickers on section titles; apricot/sky washes behind overview charts; tab panel crossfade ~280–320ms; list stagger; button hover/press. Keep Saans + lime `#c4f041` + ink grid. **No** WebGL / GSAP / Lenis port into console.
- **Overview charts (interactive, 2026-11-15):** 3 hero metrics only — **可用餘額 · 今日消耗 · 平均延遲** (+ health chip). Charts bind to `user.usage` last **7 calendar days** (sum cost / count calls / cache-hit rows; missing days = 0). Empty usage →「尚無用量，呼叫 API 後會顯示趨勢」(no fake curves). Chart A: 近 7 日花費 — Y `$` ticks + guides, X weekday labels, area+line+hit pads, hover/focus tooltip `{date, $amount}`, `role=img` + point `tabindex=0`. Chart B: 呼叫（ink）+ 快取命中（lime）grouped bars, visible legend (hover dims other series), hit-rate in tooltip only `{date, calls, hits, hitRate%}`, focusable bar groups. Shared `#chartTooltip`; `preserveAspectRatio=xMidYMid meet`; animate **once** on first paint. Secondary facts (累計花費、今日呼叫、有效金鑰、命中率) in chart meta only. Vanilla SVG — no Chart.js.
- **API key limits UX:** **總額度** / **日限額** use **不限 | 自訂** toggles; amount input only when 自訂. Store may use `0` for unlimited; UI never shows `0=不限` — list shows **不限** or `$N`. **超限行為:** segmented pills **告警 | 硬停** (no native `<select>`). Edit uses the same inline form (no `prompt()`).

## Console sections

1. **Dashboard** — 3 hero KPIs + 7d spend / calls·hit-rate SVG charts; secondary meta; service health (healthy / elevated / maintenance)
2. **Quick start** — create key → copy → Base URL / `deepseek-v4.1-flash` snippet → docs
3. **API tokens** — CRUD; per-key quota + daily limit with 不限/自訂; over-limit **告警 | 硬停** segments
4. **Data board** — recent calls (time, model, token, cost, latency); free-card rows highlight 免計
5. **Credits** — balance, orders, redeem + history; Stripe + OPCPay stubs
6. **Invite** — invite code, invitee status, granted cards/rebates; free-card SVG + activate CTA
7. **Settings** — email, password, username, delete account
8. **Inbox badge** — Admin notify unread stub (`volt/inbox-badge.js`)

## Backend wiring

- **New API (live):** self, tokens, usage, balance; Base URL `https://api.cachedeep.com/v1` (via routing proxy)
- **OPCPay sidecar (live):** purchase → poll `transactionQuery` ≥15s → on `PAID` `settlePaid` credits sidecar ledger **and** New API wallet (`add_quota`); finance order `rail: opcpay`
- **Invite free cards (live):** grant on invitee cumulative top-up ≥ 50 Deep; `GET|POST /api/pay/free-cards*`; activate → 3-day window; post-credit rebate job (see [`free-card-billing.md`](./free-card-billing.md)) — **not** global `CacheRatio`
- **Launch promo:** `promo.cacheHitFree` → New API `CacheRatio[deepseek-v4.1-flash]=0` via site-config sync (`announce-promo.md`)
- **Still mock / stub:** redeem codes UI, admin +$5 button, Stripe Checkout, inbox badge
- Admin BFF: announcements/health stubs; invite program type via sidecar `invite-program.json`

## Cache-hit free card lifecycle

1. **Granted** (invitee first top-up ≥ 50 Deep / $5 ledger while that reward type is active)
2. **Claim-by:** activate within ~6 months or void
3. **Activated:** 3 consecutive days cache-hit free; then ends
4. UI: grant date, claim-by, activate CTA, remaining window
5. Usage rows covered by card: cache-hit cost styled as **免計**

## Payment scaffold

| Provider | Role | Now |
|----------|------|-----|
| Redeem + admin credit | Console UI | Still mock |
| Stripe | Card / international | Module + checkout/webhook stubs |
| OPCPay | CN Deep packs | **Live** product discovery + purchase + settle→wallet (real Alipay once by Kyle) |

Code: `internal/frontend-template/volt/console-payments.js`

## Store layout

| Path | Role |
|------|------|
| `docs/customer-dashboard-plan.md` | This durable plan |
| `docs/auth-mail-preference.md` | Resend + Turnstile preference |
| `internal/frontend-template/console.html` | User console shell + auth |
| `internal/frontend-template/volt/console.css` | Landing craft + auth |
| `internal/frontend-template/volt/console-app.js` | Tabs, mock store, sections |
| `internal/frontend-template/volt/console-auth.js` | Auth panels, promo, captcha UI |
| `internal/frontend-template/volt/console-payments.js` | Redeem / Stripe / OPCPay |
| `internal/frontend-template/volt/inbox-badge.js` | Inbox unread stub |
| `internal/auth/` | Resend + Turnstile server scaffolds |
| `media/rewards/cache-hit-free-3d.svg` | Free-card mark |
| `media/frontend/console-*.png` | Local proof screenshots |
| `media/frontend/console-polish-*.png` | Console design polish proof (overview charts, keys UX, signup referral) |
| `media/frontend/console-charts-hover-zh.png` | Interactive overview charts hover tooltip proof |
| `media/frontend/console-charts-empty-zh.png` | Empty usage chart state proof |

## Out of scope now

Full Stripe live keys; forking New API admin; editing Admin UI/BFF core. Eco/vision **separate upstream pools** still TODO (MVP model-rewrite proxy is live — see [`routing-sidecar-plan.md`](./routing-sidecar-plan.md)).

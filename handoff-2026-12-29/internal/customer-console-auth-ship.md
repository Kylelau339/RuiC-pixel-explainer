---
cursor:
  subagentId: "bc-6ac03a8d-0cf9-54b6-99a6-5215559af0b7"
---

# Customer console + auth ship

## Done

### Customer dashboard (cust-*)
- Tabbed console: 總覽 / 快速開始 / API 金鑰 / 數據看板 / 餘額 / 邀請 / 設定
- Entry modal (Admin announcement), free-card 免計 chip, invite ≥$5, Stripe/OPCPay scaffolds
- SVG: `media/rewards/cache-hit-free-3d.svg` (+ wordmark)
- Durable plan: `docs/customer-dashboard-plan.md`

### Auth (auth-*)
- Single-panel Login ↔ Sign up ↔ Forgot ↔ Verify (animated)
- Username login; signup strength (弱/中/強); eye toggles
- Turnstile scaffold + rate-limit stub
- Resend verify + forgot mock (`internal/auth/resend.js`); unverified blocks keys/redeem
- Left black promo rotates ~5s, pauses on hover
- Preference note: `docs/auth-mail-preference.md`

## Local proof
- Auth rounded (landing craft): `media/frontend/console-auth-login-rounded-zh.png`, `console-auth-signup-rounded-zh.png`, `console-auth-forgot-rounded-zh.png`, `console-auth-promo-rounded-zh.png`
- Auth earlier: `console-auth-login-zh.png`, `console-auth-signup-ok-zh.png`, `console-auth-signup-strong-zh.png`, `console-auth-forgot-zh.png`, `console-auth-promo-a-zh.png`, `console-auth-promo-b-zh.png`
- Auth radii: layout `28px`, inputs/buttons/Turnstile `999px` pills
- Dashboard: `console-dashboard-zh.png`, `console-tokens-zh.png`, `console-usage-free-zh.png`, `console-invite-card-zh.png`, `console-credits-zh.png`, `console-settings-zh.png`
- Demo login: `demo` / `demo` · `?demo=1` · `?auth=login|signup|forgot`

## Mock vs VPS
- **Mock now:** localStorage console store, Resend/Turnstile/payments stubs
- **VPS later:** New API tokens/usage/redeem; live Resend + Turnstile secrets
- **Deploy:** volt-api production refreshed after stale partial deploy
- **dpl id:** `dpl_54G325r1cUouzM7hNepkEZVPdXm6` (rounded auth + full console-app; see `internal/cachedeep-console-rounded-deploy.md`)
- Prior stale: `dpl_8w8mYdVvhxvJEGS9RWfg1KZiUCDW` (pre-auth, part-loader) — superseded

## Ownership
- Did not edit `admin.html` / `admin-bff` core (sibling bc-2318f7c3)
- Auth scaffolds under `internal/auth/` (not admin-bff)

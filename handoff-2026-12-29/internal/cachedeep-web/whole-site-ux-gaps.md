---
cursor:
  subagentId: "bc-1db9ec88-e448-513e-abc0-b5d570bbb632"
---

# CacheDeep whole-site product/UX gaps — top 8

Scope: live `cachedeep.com` (landing, docs, console, auth, pricing, status). Sources: live HTML 2026-11-22, `preferences.md`, console/docs/status markup, prior audits (`jordan-park-persona-test`, `loopsii-leftover-copy-audit`, `launch-readiness-audit`, roadmap). Not i18n-only.

## Ranked by impact

| # | Opportunity | Surfaces | Why it bites | Lever |
|---|-------------|----------|--------------|-------|
| **1** | **Activation path → first 200** | Auth → console Quick start → docs | Welcome **1.5 Deep** + multi-agent quickstart exist, but post-verify still dumps into empty Overview (0 keys / 尚無用量). No single “verify → create key → copy curl → see spend” spine. Username-only login + email-verify gate add drop-off before first call. | Guided first-run checklist on Overview; one default curl that spends trial Deep; celebrate first hit. |
| **2** | **Pay rails honesty / Stripe** | Console Credits · FAQ · marketing | FAQ/meta promise **Alipay or Stripe**; live rail shows Stripe **Coming soon** / disabled. Intl buyers stall; CN Alipay still “needs one real PAID smoke.” Money path is the conversion cliff after activation. | Ship Stripe Checkout or strip Stripe claims sitewide until live; prove one OPCPay PAID→credit. |
| **3** | **Status as buyer trust** | `/status/` | Copy:「暫無歷史；檢查後開始記錄」+ manual「立即檢查」. Evaluators (Jordan Park) treat empty/fake-feeling uptime as no-go. Status is linked from nav but doesn’t de-risk production. | Seed/show real 90d probes; auto-check on load; latency + incident notes; never claim 100% with empty bar. |
| **4** | **`/pricing/` is a stub** | `/pricing/` vs `/#pricing` · docs | Nav Pricing → ~8KB copy page, **zero $ amounts**, no packs/Deep. Real numbers live on home card + docs only. Price shoppers bounce. | Make `/pricing/` the durable table: peak/off-peak miss/hit/out + Deep packs + link to console top-up. Keep home card compact. |
| **5** | **Landing trust debt** | Home footer · testimonials · DOM leftovers | Dead **LinkedIn / X / Instagram** `href="#"`; **Terms** → `/docs/` (mislabel); CSS-hidden Loopsii leftovers still in HTML; EN testimonials assert Stripe; waitlist「97 developers」unproven. Crawl/view-source + buyer sniff tests fail. | Remove dead socials or real URLs; real `/terms/`; purge hidden template DOM; replace or cut stock testimonials; drop fake counters. |
| **6** | **Auth friction** | Console login/signup/forgot/verify | Login = **username only** (no email); dual captcha; alphanumeric OTP; verify before keys. High cognitive load vs “Get an API key” CTA. | Email-or-username login; remember last id; tighter verify recovery; surface welcome Deep on verify success. |
| **7** | **Docs ops layer** | `/docs/` | Quickstart + dsh/OpenCode/WorkBuddy strong. Missing: error taxonomy, 401/429, latency bands, Deep↔USD, pack SKUs, peak schedule, troubleshooting. Great day-0, weak day-2 ops. | Add Errors · Billing · Cache-hit tips sections; keep agent guides. |
| **8** | **Console retention surfaces** | Overview · Data · Inbox · Settings | Empty charts OK; weak CTAs to Quick start; inbox still **mock**; Settings「危險操作」= local logout only (privacy promises delete); cache-hit savings not foregrounded in usage rows. | Overview empty → Quick start CTA; real inbox or hide; true delete-account; hit/miss cost columns + free-card chip always. |

## Explicitly deprioritized (this pass)

- i18n completeness / EN-zh polish alone
- Admin BFF / ops dashboards
- Chrome extension (separate product)
- Visual redesign of Loopsii craft (fidelity locked)

## Evidence snapshots

- Live status empty:「暫無歷史；檢查後開始記錄」
- Console Stripe: `#payRailStripe` `is-soon` / Coming soon
- Pricing page: no `0.15`/`0.30`, no pricing cards
- Footer: social `href="#"`, Terms → docs
- Console auth: username login; welcome note on Credits only

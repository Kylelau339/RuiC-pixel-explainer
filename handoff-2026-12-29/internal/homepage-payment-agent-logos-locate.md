---
cursor:
  subagentId: "bc-69e267b5-7f05-5672-b1bb-9d2798936a53"
---

# Homepage payment / agent logos — locate

`/agent` empty. Landing lives in Project store.

## Landing files

- Live homepage HTML: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/frontend-template/index.html`
- Next shell (fallback only): `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/cachedeep-web/app/page.tsx`
- Related: `…/internal/frontend-template/index.pristine.html`, `docs.html`, `pricing.html`, `console.html`
- Plan: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/plans/homepage-payment-agent-logos.plan.md`

Homepage section order: `intro` → `distraction` → `app-demo`/`dashboard` → `#why-cachedeep` → `highlights` → `folders` → `#features` → **`#trust`** → `#deepselect` → `roadmap` → `#try` → `#faq` → `outro` → footer → `#cd-geo-entity`. `#pricing` is nested (not its own mid-page logo slot). `#trust` today is text links only (Status / Docs / DeepSelect / email)—no logo rows.

## Assets / mentions

| Name | Logo asset | Mentions |
|------|------------|----------|
| Stripe | No homepage mark. Kit only: `skills/stageshow/kit/brands/stripe.svg`. Screenshots under `media/console/stripe-*` | Console Credits rail + pay docs |
| WeChat | **Missing** official mark | Stripe HKD Checkout method (`docs/stripe-integration.md`, prefs) |
| OPCPay / Alipay | No Alipay logo asset; `media/frontend/paywall-alipay-modal.png` is UI shot | Rail `opcpay`; public copy should say 支付寶 not OPCPay |
| WorkBuddy | `media/docs/workbuddy-logo.svg` (+ `.png`); mirrored in `frontend-template/media/docs/` | Console quickstart + docs |
| dsh | `media/docs/dsh-logo.svg`, `dsh-logo-black.svg`, `dsh-logo-192.png` | Console quickstart + docs |
| OpenCode (peer) | `media/docs/opencode-logo.svg` (+ `.png`) | Console quickstart |
| Hermes | **None** (no asset, no FE mention) | Plan-only |

## Recommendation

Put **payment accepts** then **works-with agents** as two thin strips **inside/expanding `#trust`**, immediately after `#features` (pre-`#deepselect`). Do not touch hero. Ship Stripe + WeChat (+ Alipay optional); agents: WorkBuddy · dsh · OpenCode now, Hermes only after asset exists. Prefer official Stripe/WeChat marks under `media/frontend/` or `media/docs/`—do not reuse stageshow kit blindly without license check.

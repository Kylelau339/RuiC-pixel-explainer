---
cursor:
  subagentId: "bc-e1d8e45f-c31b-5553-aec8-fa279a5d3aea"
---

# CacheDeep whole-site growth / conversion brainstorm

Scope: landing CTAs · DeepSelect promo · invite · pricing clarity · trust. Ranked by expected conversion lift × ship fit (locked prefs: marketing > bare discount; hero/pricing copy locked; 書面語).

## Ranked ideas (1 = highest)

1. **Hero CTA ladder → trial → pay**  
   Primary「免費試用 1.5 Deep」→ signup; secondary「查看定價」anchor. Post-signup soft nudge: first paid ≥50 → +10 (invitee +5). Stop dual equal CTAs that dilute.

2. **DeepSelect as top-of-funnel product, not mid-page aside**  
   Landing strip: 划词总结/翻译 · 每裝置 1 Deep 試用 · CTA「安裝 DeepSelect」+「已用盡？登入綁定帳號」。Store listing = AI assistant; site = invisible API. Extension exhaust → CacheDeep account is the conversion hinge.

3. **Invite share surface on landing + post-pay**  
   After first settle / console home: one-tap copy invite link + 「好友首充滿 50 → 你得命中卡，對方 +5/+10」. Landing light line under CTA (not hero clutter). Fix share-first Invite tab (already redesigned) as the loop closer.

4. **Pricing clarity without breaking locked leads**  
   Keep「官方一半價。快取命中價格再低。」Add one compact comparison card + link「完整價格見 Docs」. When `cacheHitFree` on, loud promo band must say *what* is free (命中 input only) so trust doesn’t break at invoice.

5. **Trust strip: status + cache transparency + contact**  
   Below fold (not hero): live Status chip, Base URL `api.cachedeep.com/v1`, cache-hit billing note, `CacheDeep@outlook.com`. Prefer SLA/uptime proof over “cheapest” claims.

6. **Announcement-driven urgency windows**  
   Use live `site.json` bar for timed promos (命中免費、限時碼) with clear end state. GTM `GTM-M3LJ8TJK` events on CTA / signup / pack click / DeepSelect install intent.

7. **Credits pack psychology (≥50 gate)**  
   Highlight 50 / 100 packs as「首充達標拿 +10」default; 30 as try-smaller. OPCPay CNY packs + Stripe +3% shown once at checkout, not buried.

8. **Docs → console friction kill**  
   Quickstart: Base URL + model id only (`deepseek-v4.1-flash`) +「建立金鑰」CTA. Empty Keys state already has CTA — mirror that on landing「3 步接上」section.

## Quick wins (copy/config/FE only)

- Hero primary CTA → 「免費試用」explicit (welcome 1.5).
- Pricing card footnote: 命中 vs 未命中 one line; dollars stay compact.
- Nav/footer: DeepSelect + 邀請 + Status.
- Signup: invite field prefilled from `?invite=` / FEIYU6767 path visible once.
- Console post-login: one banner stacking welcome / first-topup / invite rewards (formal zh).
- Promo bar: only when `cacheHitFree` or announcement enabled — don’t leave stale loud chrome.
- OG/Twitter already shipped — ensure DeepSelect share image distinct from API landing.
- GTM: fire `signup_start`, `topup_click_50`, `deepselect_cta` (no second GA id).

## Explicitly avoid

- Hero price tables / peak-off-peak dumps.
- 「永遠最便宜」or 0.3× race.
- Public eco model id.
- Extension NTP hijack / auto-popup promo.
- Admin/ops footnotes on public surfaces.

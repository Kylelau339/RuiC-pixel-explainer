# Whole website ship (API-133)

Merged from 3 brainstorms: product gaps, tech debt, growth.

Sources (internal):
- `internal/cachedeep-web/whole-site-ux-gaps.md`
- `internal/whole-site-polish-debt.md`
- `internal/growth-conversion-brainstorm.md`

## Ship now (one VPS FE stamp)

1. **Landing trust scrub** — remove dead social `#`, Loopsii leftovers, fake “97”/stock testimonial theater; Terms/privacy links real.
2. **Hero / nav conversion** — primary CTA → 免費試用／1.5 Deep path; add DeepSelect + 邀請 + Status to nav where missing.
3. **`/pricing/` real page** — stop stub; show half-official + packs (or redirect to home#pricing with full content); no empty $ page.
4. **Console activation** — Overview empty state → verify → create key → curl snippet → spend trial (kill dump).
5. **Pay honesty** — if Stripe not live, don’t promise it in FAQ/meta; Alipay path clear.
6. **Status honesty** — don’t show empty 90d as theater; honest empty copy or hide chart until data.
7. **Docs gaps (minimum)** — add short errors / limits / billing / cache-hit tips sections (書面語).
8. **Perf quick wins** — defer heavy WebGL/paper where safe; honor reduced-motion; don’t break locked hero copy.
9. **i18n islands** — finish remaining home/console/auth runtime strings 简/繁/EN as part of this stamp (not a separate project).

## Locked

- Hero line & pricing lead copy per `preferences.md`
- No admin notes on public
- One public model `deepseek-v4.1-flash`

## Deliverables

- Deploy VPS `frontend-live` stamp
- Proofs under `media/frontend/api133-*`
- Ship note `internal/api133-whole-website-ship.md`

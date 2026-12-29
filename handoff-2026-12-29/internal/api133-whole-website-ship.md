---
cursor:
  subagentId: "bc-55b91e58-cd67-5a3c-ac27-e2700f5935d3"
---

# Ship: API-133 — Whole website (merged plan)

Updated: 2026-11-22 (UTC) · **COMPLETE**

Plan: `docs/whole-website-ship.md`  
Inputs: `internal/cachedeep-web/whole-site-ux-gaps.md`, `internal/whole-site-polish-debt.md`, `internal/growth-conversion-brainstorm.md`

## Deploy

| Item | Value |
|------|-------|
| Mounted stamp | `/opt/cachedeep/frontend-next-20261118-052440-api104scrub3` |
| Symlink | `/opt/cachedeep/frontend-live` → 該 stamp（**未翻轉**） |
| Method | HTML + `volt/` + `media/` tar sync **into mounted stamp** + **`caddy reload` only** |
| Marker | `cachedeep-web next-export … api133-ship` |
| Build note | `next` binary unavailable in this FS (`npm` rename ENOSYS); used `port-from-template` + `emit-static-html` + `public→out` copy (same fidelity path as prior delta ships) |

## Live smoke

| URL | Result |
|-----|--------|
| https://cachedeep.com/ | 200 · markers `api133-ship` · `#trust` · `#deepselect` · signup CTAs `?auth=signup` · waitlist clock theater removed |
| https://cachedeep.com/pricing/ | 200 · rates table + Deep packs CNY · locked lead「官方一半價…」via dict · `離峰` 書面語 |
| https://cachedeep.com/terms/ | 200 · real Terms (no longer docs mislabel) |
| https://cachedeep.com/deepselect/ | 200 · zip install path · `/media/extension/cachedeep-chrome-selection-ai.zip` 200 |
| https://cachedeep.com/docs/ | 200 · `#errors` `#limits` `#billing` + existing cache/pay |
| https://cachedeep.com/status/ | 200 · `status-page.js` hides empty 90d bar |
| https://cachedeep.com/console/ | 200 · activation checklist in `console-app.js` (`renderActivation`) |

GTM-M3LJ8TJK 未動。定價數學 / `group_ratio` / 公開模型 id 未改。

## Ship-now checklist (1–9)

| # | Item | Shipped |
|---|------|---------|
| 1 | Landing trust scrub | Yes — dead socials→mailto contact; Terms→`/terms/`; waitlist clock/counter theater removed; trust + DeepSelect strips; testimonials already purged from DOM |
| 2 | Hero / nav conversion | Yes — CTA copy「免費試用 · 1.5 Deep」; signup tracks → `/console/?auth=signup`; nav DeepSelect + Invite + Status |
| 3 | `/pricing/` real page | Yes — USD rates + CNY Deep packs + connect block |
| 4 | Console activation | Yes — Overview empty-state checklist (verify → key → curl → spend trial) + CSS |
| 5 | Pay honesty | Yes — Stripe **is** live; FAQ/docs/pricing keep Stripe + Alipay; Stripe +3% stated; no false Coming-soon |
| 6 | Status honesty | Yes — hide uptime bar when `!has_history`; empty copy via i18n |
| 7 | Docs gaps | Yes — errors / limits / billing sections (書面語) + cache tips already present |
| 8 | Perf quick wins | Yes — `prefers-reduced-motion` early skip loader/WebGL path in overlay; home reduced-motion CSS |
| 9 | i18n islands | Yes — runtime catalog + `volt/i18n.js` + console/auth/payments/status/docs keys 简/繁/EN in this stamp |

## Preferences locks respected

- Hero lead & pricing lead unchanged as locked strings
- 書面語 on new public copy
- One public model `deepseek-v4.1-flash`
- No admin/ops footnotes on public surfaces
- Welcome 1.5 Deep + Deep packs CNY SKUs unchanged

## Proofs

`media/frontend/api133-*`

- `api133-home.png`
- `api133-pricing.png`
- `api133-docs.png`
- `api133-deepselect.png`
- `api133-terms.png`
- `api133-status.png`
- `api133-console.png`
- `api133-*-markers.txt`

## Deferred (not in ship-now)

- Google Search Console verify / sitemap submit / URL Inspection
- Chrome Web Store listing (zip-unpacked path stays canonical until Store)
- Distinct DeepSelect OG image
- Seeded real 90d status probe history (honesty = hide empty; not fake bar)
- Landing invite share one-liner under CTA (growth #3 soft) — Invite remains nav + console tab
- Credits pack psychology default-highlight 50/100 in console chooser
- Full purge of leftover Loopsii CSS class names / hidden loader CSS (visual already scrubbed)
- Atomic new stamp flip / `next build` in this environment (blocked by npm ENOSYS on store FS)
- Second public model / eco id (locked out)
- Admin notes on public (locked out)

## Code touched

- `internal/frontend-template/{index,pricing,docs,terms,deepselect,console,status,privacy}.html`
- `internal/frontend-template/volt/{dictionaries,i18n,overlay,console-app,console.css,status-page}.js|css`
- `internal/frontend-template/media/extension/cachedeep-chrome-selection-ai.zip`
- `internal/frontend-template/sitemap.xml`
- `internal/cachedeep-web/scripts/{port-from-template,emit-static-html}.mjs`
- `internal/cachedeep-web/app/{terms,deepselect}/page.tsx`
- `internal/api133-whole-website-ship.md`（本檔）

# Frontend polish brief (Kyle)

## Source
Unzipped template (DO NOT redesign): `/cursor/stores/self/internal/frontend-template/`
- Entry: `index.html` (Astro export of **Loopsii** freelancer SaaS landing)
- Assets: dashboard/, highlights/, lotties/, video/, testimonials/, `_astro/`
- Handoff: `DESIGN-HANDOFF.md`, `DESIGN-MANIFEST.json`

## Hard constraints from Kyle
1. **Keep the look.** Do not restyle into a different site. Preserve typography, spacing, motion, colors, hero composition, dashboard mock chrome, video/lottie treatments.
2. **Surgical edits only** for copy, overlapping text, layout bugs, logo/photo swaps where needed for the new product.
3. Template is mostly a **landing + in-page dashboard demo**; pricing/docs/console flows are incomplete — **extend in the same design language**, do not invent a new visual system.
4. **No AI-slop marketing copy.** Research sober, big-lab / developer-platform tone (think Stripe API, Cloudflare Workers, DeepSeek docs): short, concrete, no hype metaphors, no “unleash/empower/seamless/next-gen”.
5. Languages: **zh-Hant, zh-Hans, en**. Theme: **light + dark**.
6. Theme toggle: circular **ripple expand from the toggle button**.
7. Language switch: short transition; **no layout shift** (reserve widths / tabular nums / min-heights where needed).
8. Work product lives under `/cursor/stores/self/frontend/` (runnable). Keep original untouched in `internal/frontend-template/`.

## Product context
- Selling DeepSeek Flash API relay (New API backend).
- Public model: `deepseek-flash`; Base URL later `https://api.<domain>/v1`.
- Pricing display (USD / 1M, non-thinking): standard **$0.15 in / $0.60 out** (0.5x of peak $0.30/$1.20); cache-hit input shown separately (~$0.003 list × 0.5 ≈ **$0.0015** at 0.5x group, or show list cache $0.006 peak × 0.5 = **$0.003** — be consistent: use **0.5 × official peak cache hit $0.006 → $0.003/1M** for standard tier).
- Marketing: slightly cheaper via promos, not “cheapest”; cache transparency.
- Brand name: **not finalized**. Use working brand **「Volt」** (EN) / **「Volt」** (中文可保持 Volt) with easy rename constant. Do not keep Loopsii as product name in visible UI.
- Logo: generate a simple mark if needed (cute/simple geometric), or adapt existing logo-mark.svg colors; replace Loopsii wordmark carefully without breaking Lottie if fragile — if Lottie is Loopsii-specific, keep animation but overlay/replace wordmark area or disable wordmark layer.

## Deliverables
1. Runnable site in `/cursor/stores/self/frontend/` (Next.js or Astro — prefer maintainable source over patching only the 370KB HTML).
2. i18n dictionaries for all visible strings (Hant/Hans/EN).
3. Dark/light with ripple; persist preference.
4. Landing adapted: hero, features, pricing (with cache row), docs/quickstart snippet, CTA signup placeholders.
5. Dashboard demo section: retarget labels from freelancer invoices → API keys / usage / balance **without changing layout chrome**.
6. Fix known overlap/bug issues found in the export.
7. `/cursor/stores/self/docs/frontend-status.md` — what changed, what was preserved, open items (brand final name, real photos).
8. Screenshots under `/cursor/stores/self/media/frontend/` proving light/dark and locale switch (desktop + mobile if possible).

## Out of scope
- Real New API auth wiring (mock OK)
- Buying domain/VPS
- Complexity routing UI
- Full redesign / purple AI aesthetic / new card-heavy hero

## Acceptance
- Side-by-side feel matches Loopsii export; Kyle should recognize the same site with new words.
- Locale switch does not jump layout.
- Theme ripple originates at the control.
- Pricing shows cache-hit line.

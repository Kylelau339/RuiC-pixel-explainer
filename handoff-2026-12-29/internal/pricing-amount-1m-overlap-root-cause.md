---
cursor:
  subagentId: "bc-a99a43cb-09f1-50c6-b388-6b39f1b00671"
---

# CacheDeep pricing: `$0.30` / `$0.15` overlaps `1M輸入` — root cause

**Verdict:** Visible card is a **WebGL paper canvas texture**, not the DOM. Prior fixes only shrank/restacked `.pricing_amount` / `.pricing_period` in `overlay.css`. Under `.pricing.is-gl`, those nodes are `opacity: 0`. Both peak and CacheDeep use the same canvas painter that **right-aligns period onto the amount baseline**.

Evidence shots (still broken after “compact” CSS):  
`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/kyle-pricing-overlap-{peak,ours}.png`,  
`…/pricing-amount-compact-{peak,ours}-zh.png`,  
`…/prod-pricing-amount-fix-{peak,ours}-zh.png`.

---

## 1. Exact DOM structure (amount vs `1M輸入`)

Source: `/cursor/stores/self/internal/frontend-template/index.html` ~L34 (pricing sheet).

```html
<div class="pricing_sheet relative aspect-[535/530] w-535 …" data-pricing-sheet>
  <!-- BOTH panels are absolute inset-0 stacked; inactive → opacity 0 -->
  <div class="pricing_price absolute inset-0 flex flex-col justify-between p-40 …"
       data-plan-price="monthly" …>          <!-- peak $0.30 -->
    <p class="pricing_card-title">官方高峰</p>
    <div class="flex flex-col items-start">
      <p class="flex items-end gap-4">       <!-- intended ROW: amount | period -->
        <span class="pricing_amount">$0.30</span>
        <span class="pricing_period py-12" data-i18n="pricing.period">/ 1M in</span>
      </p>
    </div>
  </div>

  <div class="pricing_price absolute inset-0 …" data-plan-price="yearly" …>
    <p class="pricing_card-title">CacheDeep</p>
    <div class="flex flex-col items-start">
      <p class="flex items-end gap-4">
        <span class="pricing_amount">$0.15</span>
        <span class="pricing_period py-12">/ 1M in</span>
      </p>
      <p class="pricing_note -mt-10 self-end py-12">…</p>
    </div>
  </div>
</div>
```

| Node | Classes | Positioning |
|------|---------|-------------|
| Panel | `.pricing_price.absolute.inset-0` | Absolute fill of sheet (not amount/period themselves) |
| Row | `p.flex.items-end.gap-4` | Flex **row**, cross-align end (baseline band) |
| Amount | `.pricing_amount` | In-flow span; **no** `position:absolute` in DOM |
| Period | `.pricing_period.py-12` | In-flow span; **no** `position:absolute` in DOM |
| i18n | `dictionaries.js` `pricing.period` → `/ 1M 輸入` (zh-Hant) | Applied by `overlay.js` |

**What users see is not this DOM.** `paper.BdJHLWxu.js` adds `is-gl` and paints a texture; CSS then hides the DOM panel.

---

## 2. Current CSS that sizes/positions the amount

### A. Base Loopsii (what the design assumed) — `index.html` inline (~L1)

```css
.pricing_amount { font-size: calc(164 * var(--spacing)); line-height: .9; … }
.pricing_period, .pricing_note { font-size: calc(28 * var(--spacing)); white-space: nowrap; line-height: .9; }
.pricing.is-gl .pricing_sheet { background: 0 0; }
.pricing.is-gl .pricing_price { opacity: 0; }   /* ← DOM card invisible when GL on */
```

### B. Overlay “fix” (3rd attempt) — `volt/overlay.css` L1079–1135

```css
/* tries column stack + shrink — only affects hidden DOM under is-gl */
.pricing_price p.flex.items-end { flex-direction: column !important; gap: 14px !important; … }
.pricing_amount { font-size: 38px !important; line-height: 1.05 !important; … }
.pricing_period { position: relative !important; font-size: 16px !important; padding: 0 !important; … }
```

Prior deploy note still referenced `92 * var(--spacing)` (`internal/cd-overlap-prod-deploy.md`) — also DOM-only.

### C. Actual on-screen painter — `_astro/paper.BdJHLWxu.js` L147, function `x`

When plan has `note` (always true after `overlay.js` stamps peak+ours notes):

| Glyph | Font | Anchor | Coordinates (card 535×530, `r≈1`) |
|-------|------|--------|-----------------------------------|
| amount | **164×r**, weight 500 | left @ `d=40` | baseline Y ≈ `458.8` |
| period | **28×r**, weight 600 | **`textAlign:'right'`** @ `x=d+363` (=403) | baseline Y ≈ `446.8` (**only 12px above amount**) |

```js
// note branch (peak + CacheDeep both hit this)
s(164,500); o.textAlign=`left`;
o.fillText(i.amount, d, t+u(164,.9));
s(28,600); o.textAlign=`right`;
o.fillText(i.period, d+363*r, t-12*r+u(28,.9));
```

`$0.30` / `$0.15` at 164px extend into x≈400 → collide with right-aligned `/ 1M 輸入`. **This is absolute canvas placement, not CSS absolute** — same visual class of bug.

`init()` also does `this.section.classList.add('is-gl')` (same file L147).

---

## 3. Why prior shrinks failed (peak **and** CacheDeep)

1. **Wrong surface.** Fixes targeted `overlay.css` / DOM. With WebGL, `.pricing.is-gl .pricing_price { opacity: 0 }` — user never sees the shrunk DOM.
2. **Shared painter.** Toggle only swaps which textured sheet is in front (`Pricing.x4rc6tP3.js` flips plan; paper `flip`). Both plans call the same `x()` note-branch → both overlap.
3. **Notes force the bad branch.** `overlay.js` `stampPricePanel` always writes `.pricing_note` / plans JSON with notes → canvas takes the `if (i.note)` path (right-aligned period), not the measure-width side-by-side path.
4. **Column flex never reaches GL.** Even `flex-direction: column` + 38px cannot change `fillText` at font 164 + period at fixed right edge.
5. “Proof” screenshots after compact CSS still show giant overlapping amount — consistent with GL texture still at 164.

`Pricing.x4rc6tP3.js` only toggles `is-yearly` / `is-active`; it does not lay out text.

---

## 4. Concrete durable fix (layout change, not another font-size poke)

### Preferred — patch the canvas painter (keeps flip)

In `/cursor/stores/self/internal/frontend-template/_astro/paper.BdJHLWxu.js` function `x` (L147):

1. **Stack:** draw `period` **below** `amount`, `textAlign:'left'`, same left padding `d`.
2. **Reserve vertical band:** e.g. amount size ~56–72 (or `min(72, …)`), then `periodY = amountBaseline + amountDescent + 12*r` (never `t-12*r` on the same band).
3. **Delete** `textAlign:'right'` + `fillText(i.period, d+363*r, …)` overlay.
4. Apply the same stack in the **no-note** branch (`d+p+4*r` side placement also collides for wide CJK period).
5. After patch, force `renderCards(true)` once i18n/`data-pricing-plans` updates (`overlay.js` sync), or re-read plans before paint.

Pseudo:

```js
const amountSize = 56;
const periodSize = 18;
const amountBaseline = n - 32*r - 80*r; // leave room under amount
s(amountSize, 500); o.textAlign = 'left';
o.fillText(i.amount, d, amountBaseline);
s(periodSize, 600);
o.fillText(i.period, d, amountBaseline + 14*r + periodSize); // clear gap, left stack
// note stays under that, or at bottom with its own reserved Y
```

### Fallback / belt-and-suspenders

- **Disable GL** when branding overlay owns pricing: skip `classList.add('is-gl')` or `prefers-reduced-motion` path always — then DOM + existing column CSS works (lose paper flip).
- Keep `overlay.css` column stack as reduced-motion / no-WebGL fallback; do not treat it as the primary fix.

### Do **not** do

- Another `font-size` on `.pricing_amount` alone.
- Rely on `z-index` / `padding:0` on `.pricing_period`.
- Assume toggle-specific CSS — both modes share one painter.

### Verify

Hard-refresh prod, both toggle states: period fully clear of amount glyphs; no reliance on opacity-0 DOM. Confirm `paper.BdJHLWxu.js` response hash changed (not only `overlay.css`).

---

## File map

| File | Role |
|------|------|
| `…/frontend-template/index.html` L34 | DOM structure; L1 base `.pricing_amount` 164×spacing + `.pricing.is-gl` hide |
| `…/frontend-template/volt/overlay.css` L1079–1135 | Failed DOM-only shrink/stack |
| `…/frontend-template/volt/overlay.js` L181–274 | Stamps amounts/notes/plans → feeds paper |
| `…/frontend-template/volt/dictionaries.js` ~L250 | `pricing.period` = `/ 1M 輸入` |
| `…/frontend-template/_astro/paper.BdJHLWxu.js` L147 | **Root cause:** canvas absolute text |
| `…/frontend-template/_astro/Pricing.x4rc6tP3.js` | Toggle only; no text layout |

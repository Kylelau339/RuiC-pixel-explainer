---
cursor:
  subagentId: "bc-0cb1f11a-2588-5649-b1d4-334b8cc45c21"
---

# API-239 — Homepage live price contrast + payment/agent logos

**Status:** live · stamp `api239d` · markers `API239-PRICE-LOGOS.txt` / `API239B-PLATFORMS.txt` / `API239C-POLISH.txt` / `API239D-MONEY.txt`  
**Deploy:** overlay-only onto `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (no whole-tree flip)  
**Backup:** `/opt/cachedeep/backups/api239d-20261203 (see VPS backups)/` (priors `api239b-…` / `api239-…`)  
**When:** 2026-12-04 Asia/Taipei  
**Plan:** `plans/homepage-payment-agent-logos.plan.md` (todos completed)

## Note on markup source

Plan text named `internal/frontend-template/index.html`, but **live homepage is OpenDesign** (`preferences.md` lock / api140). Shipped against live OD `index.html` (mirrored to `internal/opendesign-landing/cachedeep.production.html` + `live-mirror/`). Loopsii template `#trust` left alone.

## What shipped

### 1. Prominent live price contrast (`#pricing`)

- Locked lead kept:「官方一半價。快取命中價格再低。」
- New Ours vs Official card: big CacheDeep amount, muted/struck official peak **$0.30 / $0.006 / $1.20**, chips **0.5× 高峰 / 0.25× 離峰**, dual peak/off-peak miss row.
- **Ours amounts from** `GET /api/public/pricing` via `pricing-boot.js` + `data-cd-price` / `data-cd-mult` (no hardcoded CacheDeep $).
- Calculator listens to `cd:pricing` for live miss/hit/out.
- Full tables remain docs-only.

### 2. `#trust` payment strip

Stripe + 微信支付 + 支付寶 · short 書面語 accepts line.

### 3. `#trust` agent strip

**api239:** Hermes · WorkBuddy · dsh · OpenCode.

**api239b expand:** Cursor · Claude Code · Continue · Cline · OpenAI SDK · Hermes · WorkBuddy · dsh · OpenCode.

Line:「OpenAI 相容客戶端均可接入；以下為常用平台。」(简/EN parallel).

### Assets (`media/frontend/`)

| File | Source |
|------|--------|
| `logo-stripe.svg` | Simple Icons (brand-safe mono) |
| `logo-wechat.svg` | Simple Icons |
| `logo-alipay.svg` | Simple Icons |
| `logo-hermes.png` | Official Hermes site favicon |
| `logo-workbuddy.svg` / `logo-dsh.svg` / `logo-opencode.svg` | Reused from `media/docs` |
| `logo-cursor.png` | Cursor GitHub org avatar |
| `logo-claude.svg` | Simple Icons (Claude) |
| `logo-continue.png` | Continue VS Code extension icon (upstream repo) |
| `logo-cline.png` | Cline upstream `assets/icons/icon.png` |
| `logo-openai.svg` | Simple Icons (OpenAI) |

### i18n

`od.price.*` + `od.trust.*` in 繁 / 简 / EN (`od-landing-dict.js`). Cache-bust `?v=api239`.

## Overlay files

| Path | Role |
|------|------|
| `index.html` | Price contrast + `#trust` + script pins |
| `volt/cd-trust-price.css` | Contrast + logo strip styles |
| `volt/pricing-feed.js` | `data-cd-mult` + window label |
| `volt/pricing-boot.js` | Boot feed; re-apply after lang |
| `volt/od-landing-dict.js` / `od-landing-i18n.js` | 繁/简/EN |
| `media/frontend/logo-*` | Marks |
| `API239-PRICE-LOGOS.txt` | Marker |

Store mirrors: `internal/opendesign-landing/live-mirror/` · `internal/cachedeep-web/{public,out}/volt` · repo `internal/cachedeep-web/public/…`

## Proof

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/`

| Artifact | What |
|----------|------|
| `api239-price-desktop-zh.png` | Desktop 繁 · price card |
| `api239-trust-desktop-zh.png` | Desktop 繁 · logos |
| `api239-price-trust-desktop-zh.png` | Combined |
| `api239-price-desktop-zhs.png` / `api239-trust-desktop-zhs.png` | 简 |
| `api239-price-desktop-en.png` / `api239-trust-desktop-en.png` | EN |
| `api239-price-mobile-zh.png` / `api239-trust-mobile-zh.png` | Mobile 390 |
| `api239-price-trust-scroll-desktop-zh.mp4` (+ `.webm`) | Scroll proof |
| `api239b-trust-desktop-zh.png` / `zhs` / `en` | Expanded platforms 繁/简/EN |
| `api239b-trust-mobile-zh.png` | Mobile 390 |
| `api239b-platforms-desktop-zh.png` | Agent logos close-up |
| `api239b-price-trust-desktop-zh.png` | Pricing + trust |
| `api239b-trust-scroll-zh.webm` | Scroll into trust |

Live: `data-stamp=api239b`; `#pricing` has `cd-price-contrast`; `#trust` present; assets 200.

## Known notes

- **api239d:** `moneyCompact` keeps minFrac (output stays `$0.30`, not `$0.3`).
- **api239c:** Bugbot polish — compact active-window money formatting; official `/ 1M` unit no longer inherits line-through.
- **api239b:** nine agent marks; desktop may wrap last item if viewport narrow — CSS max-width 1080px / tighter gaps.
- Big Ours figure follows **active window** from feed (often off-peak `$0.075`); peak `$0.15` shown in dual row + 0.5× chip.
- Minor mobile horizontal overflow (~20px) from existing marquee/ticker — pre-existing, not introduced by trust strip.
- No merge (per Kyle).

## Rollback

Restore from `/opt/cachedeep/backups/api239-20261203T184405Z/` onto `frontend-live` (index + volt dict/i18n/pricing*/cd-trust-price.css). Remove `media/frontend/logo-{stripe,wechat,alipay,hermes}.*` if desired.

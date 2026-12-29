---
cursor:
  subagentId: "bc-ba67dd42-c76b-5b09-913b-9e778bf3b2f7"
---

# API-143 — `/pricing/` OpenDesign restyle (ship)

**Status:** live on `https://cachedeep.com/pricing/` · 2026-11-23 UTC  
**Stamp:** `frontend-next-20261123-api143-pricing-od` · `data-stamp=api143-pricing-od`  
**Source language:** `internal/opendesign-landing/cachedeep.html` (+ homepage Nº 04 compare feel)  
**Ownership:** dedicated `/pricing/` only — did not edit homepage `index.html`.

## What shipped

| Item | Detail |
|------|--------|
| Page | Full OD paper page (warm `#efe7d2`, Inter Tight / Playfair / Noto Serif TC / JetBrains Mono, side rails, sticky nav, reveal motion). |
| Lead (locked) | H1:「官方一半價。快取命中價格再低。」 |
| Compare | Official peak **$0.30 / $0.006 / $1.20** vs CacheDeep 低峰 **$0.075 / $0.0015 / $0.30** per 1M. |
| 省 75% | Ours off-peak = 25% of official peak on every row → column tag + caption「省 75%」。 |
| Extra sections | Nº 03 Deep packs (CNY locks); Nº 04 Base URL / model + CTAs; off-peak bill estimator. |
| Short copy | No long dollar tables in lead; docs link for full schedule. |
| Sources updated | `internal/cachedeep-web/out/pricing/index.html` · `internal/frontend-template/pricing.html` |

## Deploy

| Step | Value |
|------|-------|
| VPS | `root@83.229.125.201` |
| Method | Copy live stamp (`api142-docs-od` at cutover) → overlay `pricing/index.html` only → symlink flip + Caddy recreate; later in-place 「省 75%」patch + reload |
| Live | `/opt/cachedeep/frontend-live` → `/opt/cachedeep/frontend-next-20261123-api143-pricing-od` |
| CF purge | No CF API token on VPS secrets this run; edge already `cf-cache-status: DYNAMIC` for HTML |
| Vercel | Not redeployed |
| GitHub PR | N/A — production FE lives in Project store / VPS stamps, not `RuiC-pixel-explainer` |

## Proofs

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/`

| File | Shows |
|------|-------|
| `api143-pricing-hero.png` | OD hero + locked lead |
| `api143-pricing-compare.png` | Peak vs 低峰 amounts + **省 75%** tag/caption |
| `api143-pricing-mobile.png` | Mobile first viewport |

Live curl: stamp `api143-pricing-od`;「省 75%」+ `$0.075` present in HTML.

## Residual

- Sibling homepage in-page `#pricing` left alone (API-140 owns).
- Announce / cache-hit-free band still mounts from site-config (product promo).
- No Cloudflare API token in `/opt/cachedeep/secrets` for purge this run.

## Rollback

`ln -sfn /opt/cachedeep/frontend-next-20261123-api142-docs-od /opt/cachedeep/frontend-live` then recreate Caddy (or prior `api141-console-od` / `api140-opendesign`).

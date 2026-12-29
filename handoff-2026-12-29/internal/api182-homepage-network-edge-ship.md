---
cursor:
  subagentId: "bc-417aa9c1-cca7-5d84-8099-9828716ae6eb"
---

# API-182 — Homepage network edge / 24h continuity (ship)

**Status:** live · stamp `api182c-network-edge` · marker `API182-NETWORK-EDGE.txt`  
**Deploy:** overlay-only onto `/opt/cachedeep/frontend-live` → `frontend-next-20261123-api141-auth-fit-motion` (no whole-tree flip)  
**Backup:** `/opt/cachedeep/backups/api182-20261127T141043Z/`  
**When:** 2026-11-27 Asia/Taipei

## Angle (Kyle)

Homepage advantage = **24h uninterrupted AI runs** — fewer Continue clicks from reseller network drops. Soft reliability / long-session continuity. **Motion required** (not words-only). No invented uptime %.

## Footnote refresh (`api182c` · measured)

Sources: [`docs/network-deep-optimize.md`](../docs/network-deep-optimize.md) (API-180) · [`docs/network-reliability.md`](../docs/network-reliability.md) (API-181).

| Locale | `od.edge.note` |
|--------|----------------|
| zh-Hant | 邊緣 24h 讀寫 · 無 Node 5 分鐘斷線 · SSE 保活 15s · 軟恢復 · 公開 TTFB 約 1.4s。 |
| zh-Hans | 边缘 24h 读写 · 无 Node 5 分钟断线 · SSE 保活 15s · 软恢复 · 公开 TTFB 约 1.4s。 |
| en | Edge 24h read/write · no Node 5-minute kill · SSE keepalives every 15s · soft-resume · public TTFB ~1.4s. |

Proof: `media/frontend/api182-network-footnote-measured-zh.png`

## What shipped

One paper composition section `#network` (IV · 004/009) between capabilities and pricing:

| Motion | What |
|--------|------|
| Unbroken stream | Coral dash travels along continuous SVG path |
| Silent reconnect | Mid-path pulse ring (soft retry visual) |
| Long-run timeline | 0h → 24h fill (~9.5s loop) |

Brand-first `CacheDeep` wordmark above headline. No stats dashboard / no purple AI look. `prefers-reduced-motion` → static filled timeline.

Optional pricing strip `#network-edge` → links to `/#network`. Docs body not rewritten.

### Copy (locales)

| Locale | H2 | Lead gist |
|--------|----|-----------|
| zh-Hant | 二十四小時，把任務跑完。 | 少因中轉斷線而點 Continue… |
| zh-Hans | 二十四小时，把任务跑完。 | 少因中转断线而点 Continue… |
| en | Run for *24 hours* without stopping. | Fewer Continue clicks from reseller network drops… |

Footnote: measured edge facts (see `api182c` table above). No uptime %.

## Overlay files

| Path | Role |
|------|------|
| `index.html` | Section + stamp + asset busts + foot link |
| `pricing/index.html` | Compact strip + CSS |
| `volt/cd-network-edge.css` | Paper layout + 3 keyframes |
| `volt/cd-network-edge.js` | IntersectionObserver → `.is-on` |
| `volt/od-landing-dict.js` | `od.edge.*` 繁/简/EN |
| `volt/od-landing-i18n.js` | dict import `?v=api182-network-edge` |
| `API182-NETWORK-EDGE.txt` | marker |

Store mirrors: `internal/cachedeep-web/out/` (+ `public/volt/` for new assets/dict/i18n).

## Proof

Directory: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/frontend/`

| Artifact | What |
|----------|------|
| `api182-network-desktop-zh.png` | Desktop · 繁 section |
| `api182-network-desktop-zhs.png` | Desktop · 简 |
| `api182-network-desktop-en.png` | Desktop · EN |
| `api182-network-mobile-zh.png` | Mobile 390 · 繁 |
| `api182-network-inpage-zh.png` | In-page scroll context |
| `api182-pricing-strip-zh.png` | Pricing compact strip |
| `api182-network-motion-zh.webm` | Motion proof (stream + pulse + timeline) |
| `api182-network-footnote-measured-zh.png` | Footnote with measured 24h / SSE 15s / soft-resume / TTFB ~1.4s |

Live checks: stamp `api182c-network-edge`; `#network` note shows measured copy; dict `od.edge.note` 繁/简/EN includes TTFB ~1.4s (no uptime %).

## Notes / follow-ups

- Section renumbered subsequent homepage romans to `/009` (pricing V … FAQ VIII).
- Cache-hit poster may still auto-open on homepage when `promo.cacheHitFree` — dismiss before judging section; motion lives under the poster.
- During first deploy, a dual-`index.html` scp briefly clobbered homepage with pricing HTML; restored immediately (live size ~107k, `cd-edge` present).

## Rollback

Restore from `/opt/cachedeep/backups/api182-20261127T141043Z/` onto `frontend-live` (index + od-landing-dict/i18n + pricing). Remove `volt/cd-network-edge.{css,js}` if desired.

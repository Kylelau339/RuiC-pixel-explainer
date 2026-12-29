---
cursor:
  subagentId: "bc-84ff9e97-feb7-5059-b7a4-c7dbb231379c"
---

# API-93 — Half official off-peak list pricing (+ live billing)

Updated: 2026-11-17 (UTC) · **SHIPPED**

## Stamp

| Item | Value |
|------|-------|
| Live | **`frontend-next-20261117-112013-api93b`** |
| Prior | `frontend-next-20261117-104440-api93` (first cut; superseded for live-format list lines) |
| Base kept | paintLive (2) · dsh chooser/logos · full Next `out/` (never partial volt) |
| Method | `scripts/deploy-vps.sh` from `/tmp` build (store FS breaks npm rename) |

## List prices (USD / 1M)

| | Miss | Hit | Out |
|--|-----:|----:|----:|
| **CacheDeep standard** | **$0.075** | **$0.0015** | **$0.30** |
| Official peak (unchanged) | $0.30 | $0.006 | $1.20 |
| Promo tier (codes) | $0.0675 | $0.00135 | $0.27 |

Copy locked to **離峰／off-peak half** (not 「官方 0.5×」peak). Chip: `0.5× off-peak` / `離峰一半`.

## New API billing (live)

| Knob | Value |
|------|-------|
| `ModelRatio[deepseek-v4.1-flash]` | **0.15** (unchanged peak-miss anchor) |
| `CompletionRatio` | **4** (unchanged) |
| `GroupRatio` | **`default`/`standard` = 0.25**, `promo` = **0.225** (was 0.5 / 0.45) |
| `CacheRatio[flash]` | **0** while 命中完全不計費 promo on (restore **0.02** when off) |

Dry calc (quota÷500000, list `cache_ratio=0.02`):

- 1M miss → **$0.075**
- 1M hit → **$0.0015**
- 1M out → **$0.30**

Users sampled are on group **`default`** → billed at **0.25**.

## FE sources updated

- `internal/frontend-template/volt/brand.js` · `pricing.json` · `pricing-feed.js` · `dictionaries.js` · `overlay.js` (live-format amount/note/items from `PRICING`) · HTML/docs/admin/meta
- Docs contract/runbook tables: `docs/backend-api-contract.md`, `docs/backend-runbook.md`
- Cache-bust `?v=api93-02` on overlay/pricing-boot/dictionaries/brand imports

## Promo UI note

While `promo.cacheHitFree` is on, `site-announce` zeros **displayed** hit to `$0` / `$0.0000` (billing = `CacheRatio=0`). List SSOT in `brand.js` / `pricing.json` remains **$0.0015**.

## Proof screenshots

| Path |
|------|
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/pricing/homepage-ours-zh.png` |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/pricing/homepage-peak-zh.png` |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/pricing/docs-pricing-snippet.png` |

## Smoke

| Check | Result |
|-------|--------|
| `https://cachedeep.com/volt/pricing.json` | miss 0.075 · hit 0.0015 · out 0.3 · group_ratio 0.25 |
| Homepage ours | $0.075 / out $0.30 · chip `0.5× off-peak` |
| Homepage peak | $0.30 / $0.006 / $1.20 unchanged |
| Docs table | miss $0.075 · out $0.30 · peak col unchanged · hit $0 under promo |
| `GroupRatio` live | `{"default":0.25,"standard":0.25,"promo":0.225,...}` |
| `paintLive` | 2 matches in live `console-app.js` |
| Secrets | none printed |

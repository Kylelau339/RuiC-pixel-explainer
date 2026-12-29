---
cursor:
  subagentId: "bc-25c323c4-35c8-5fd1-aa8e-8571053e951b"
---

# API-187 follow-up — CWS screens + promo + trilingual 說明

## Assets (all 8-bit RGB PNG, no alpha)

Dir: `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/store-screens/`

| File | Size | Mode |
|------|------|------|
| `01-selection-chip.png` | 1280×800 | RGB |
| `02-popup-chat.png` | 1280×800 | RGB |
| `03-sidepanel-chat.png` | 1280×800 | RGB |
| `04-settings-account.png` | 1280×800 | RGB |
| `05-translate-result.png` | 1280×800 | RGB |
| `promo-440x280.png` | 440×280 | RGB |
| `marquee-1400x560.png` | 1400×560 | RGB |

Verified with Pillow + `file` (8-bit/color RGB, non-interlaced). Flattened onto cream `#efe7d2` — no alpha channel.

## Listing

`/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/deepselect-chrome-store-listing.md`

說明 section has three labeled paste blocks: **1. English · 2. 繁體中文 · 3. 简体中文**. Screenshot + promo + marquee tables updated.

## Method (updated)

**01–05 upgraded** by [Capture CWS store screenshots](bc-a61ac710-e383-580d-be54-944813b4b4a5): real unpacked DeepSelect **v0.6.7** in headed Chrome on `:1` (CDP `Extensions.loadUnpacked`; API mocked; 繁體 prefs). Promo + marquee unchanged (composed earlier).

Capture video: `/opt/cursor/artifacts/deepselect-store-screens-capture-session.mp4`

Known cosmetic (extension, not capture): result-card header can show 简「翻译」 while UI lang is 繁. Address bar shows `localhost:8765` (demo page for content-script http match).

## Related

Icon/zip: `internal/api187-store-icon-listing-ship.md`

---
cursor:
  subagentId: "bc-da3fd3bc-2dcf-5a52-b021-f0cf7d80174d"
---

# Ship: API-209 — Invite N°07 poster (inline, centered, zoom)

**Status:** live · stamp **`api209d`**  
**When:** 2026-11-28 Asia/Taipei  
**Deploy:** overlay-only → `/opt/cachedeep/frontend-live`  
**Live:** https://cachedeep.com/console/#invite

## Final behavior

1. Poster **inline on Invite / 邀請** (page content).
2. **Centered** in the Invite content column (`margin: auto`, measured center delta 0px).
3. **Click poster → lightbox zoom**; Esc / backdrop / ✕ closes.
4. Locale PNG follows UI lang (EN / zh-Hant / zh-Hans).
5. No balance/餘額 popup. No once-localStorage nag.

## Stamp ladder

| Stamp | Notes |
|-------|-------|
| api209 | balance modal (superseded) |
| api209b | once-dismiss (superseded) |
| api209c | inline Invite (superseded layout) |
| **api209d** | **centered + click zoom — current** |

## Overlay

| Path | Role |
|------|------|
| `console/index.html` | `data-stamp=api209d`, `<figure data-cd-invite-poster>` |
| `volt/console-app.js?v=api209d` | binds inline poster |
| `volt/invite-referral-popup.js` | locale paint + lightbox |
| `volt/invite-referral-popup.css` | center + zoom chrome |
| `media/invite-poster/referral-n07-*.png` | Kyle assets |

Backup: `/opt/cachedeep/backups/api209d-20261128T132235Z/`  
Marker: `/opt/cachedeep/config/API209D-INVITE-POSTER-ZOOM.txt`

## Proof

| Artifact | What |
|----------|------|
| `media/console/api209d-invite-centered-hant.png` | 繁 Invite · poster centered |
| `media/console/api209d-invite-lightbox-open.png` | click → zoom lightbox |
| `media/console/api209d-invite-lightbox-en.png` | EN lightbox |
| `media/console/api209d-center-zoom-proof.txt` | `pass=true` · center_delta=0 · Esc/backdrop close |

## PR

Store-only — **no GitHub PR**.

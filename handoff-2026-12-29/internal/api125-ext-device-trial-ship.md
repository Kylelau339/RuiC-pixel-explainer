---
cursor:
  subagentId: "bc-ceefec55-2074-58bd-8163-828bf2a43253"
---

# Ship: API-125 — Extension 1 Deep / device trial + Stageshow demo

Updated: 2026-11-21 (UTC) · **COMPLETE** (sidecar live; extension unpacked v0.2.0; Stageshow `--gate` passed)

## Goal

Server-enforced **1 Deep per device** trial for CacheDeep 划词助手, then login CTA + user API Key. Rebuild selection demo as Stageshow. AI tool（非中转站）；書面語；无 NTP 劫持。

## How trial works

1. Extension mints opaque `device_id` (`crypto.getRandomValues` → base64url) into `chrome.storage.local`.
2. Without user API Key, `background.js` calls:
   - `POST https://cachedeep.com/api/ext/trial/claim`
   - `POST https://cachedeep.com/api/ext/trial/chat`
3. Sidecar hashes `device_id` with `CD_EXT_DEVICE_SALT` → ledger `ext_device:<sha256>`.
4. First claim grants **50 000 quota** (= **1 Deep** = **$0.10**). Same device never re-grants full quota.
5. Chat is proxied with **server-only** `CD_EXT_TRIAL_KEY` (not in the extension binary). Usage → estimated New API quota deducted from the device ledger.
6. When remaining ≤ 0 (or upstream pool empty) → **402** + `need_login` → options / result card CTA to `https://cachedeep.com/console/`; user pastes API Key → `https://api.cachedeep.com/v1`.

## Anti-abuse

| Measure | Detail |
|---------|--------|
| Server ledger | Never trust client counters |
| Hash at rest | Plain `device_id` not stored |
| No scrapable shared key in ext | Upstream key only in `/opt/cachedeep/secrets/ext-trial.env` |
| Reject re-claim grant | Idempotent status for known device |
| Soft IP claim cap | 5 / IP / UTC day |
| Soft chat caps | 40 / device / day · 60 / IP / day |
| Upstream pool backstop | Token `remain_quota` hard ceiling |
| Revoke / rotate | `POST /api/ext/trial/revoke` + rotate env key |
| Soft fingerprint | Secondary only (`X-CD-Soft-Fp`) |

**Honest limit:** Chrome cannot stop determined farms (fresh profiles / VMs). Goal is make scraping a shared key useless and bind spend to opaque device + IP soft caps — 「呢個機就要做好佢」≠ unhackable.

## Load path (Kyle)

1. Chrome → `chrome://extensions` → 开发者模式 → **加载已解压的扩展程序**
2. Select:
   `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai`
3. Options → see **剩余试用**; or划词 without Key (auto claim).
4. After exhausted → Console signup/login → paste API Key → save.

## Deploy (done)

| Item | Value |
|------|-------|
| VPS | `root@83.229.125.201` |
| Sidecar | `/opt/cachedeep/opcpay-sidecar` · `lib/ext-trial.js` + routes |
| Secret | `/opt/cachedeep/secrets/ext-trial.env` (chmod 600; names only in logs) |
| Caddy | `handle /api/ext*` + `api.cachedeep.com` `handle /ext*` |
| Health | `https://cachedeep.com/api/ext/health` → `upstream_configured: true` |
| Smoke | claim → reclaim(already) → chat spent ~54 quota → rem ≈ 0.999 Deep |

## Stageshow demo

| Piece | Path |
|-------|------|
| Example (author) | `skills/stageshow/examples/cachedeep-selection/` |
| Ship mirror | `internal/chrome-selection-ai/demo-stageshow/` |
| Still | `media/extension/selection-stageshow-still.png` |
| Contact sheet | `media/extension/selection-stageshow-contact.png` |
| Compact still | `media/extension/selection-stageshow-still-390.png` |
| Gate | **rehearsal passed** (wide 720) |

Story: select text → 总结 → result card. Replaces weak HTML demo as the primary marketing motion (old `selection-floating-result.png` kept for reference).

## Files

### Extension

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/manifest.json` (v0.2.0)
- `…/background.js` · `options.html` · `options.js` · `options.css` · `content.js` · `content.css` · `README.md`
- `…/demo-stageshow/`

### Sidecar

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/lib/ext-trial.js`
- `…/server.js` · `docker-compose.yml` · `ext-trial.env.template` · `README.md`

### Docs / media

- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/chrome-selection-ai-plan.md` (device trial section)
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/selection-stageshow-*.png`
- `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/skills/stageshow/examples/cachedeep-selection/`

## Out of scope

- Chrome Web Store publish
- Claiming Chrome can stop all farms
- Changing welcome 1.5 Deep (separate from device trial)

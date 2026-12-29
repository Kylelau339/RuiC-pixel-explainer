---
cursor:
  subagentId: "bc-cf07e8d9-2680-50cb-bf5b-1c68d4d9a6ad"
---

# Ship: API-216 — Admin finance XSS / order-id charset (P0 #3)

**When:** 2026-11-28 Asia/Taipei  
**Agent:** bc-cf07e8d9-2680-50cb-bf5b-1c68d4d9a6ad  
**PR:** [#14](https://github.com/Kylelau339/RuiC-pixel-explainer/pull/14) · **MERGED**

## Checklist §3

| Item | Status |
|------|--------|
| FE escapeHtml on finance + user orders + drawer | **Live** `admin.js?v=api216c` (+ users/promo/redeem/signup-invite + openUserDrawer) |
| Server charset `[A-Za-z0-9_-]{1,64}` | **Live** — surgical gates on healthy base |
| Scrub poisoned ids (no delete) | **Done** — 27 → 0 XSS rows (XSS-only intents) |
| CSP enforce | **Live** on cachedeep.com |

## VPS

| Item | Value |
|------|--------|
| FE stamp | `api216c` |
| Charset backup | `/opt/cachedeep/backups/api216-charset-20261128T134341Z/` |
| FE/CSP backup | `/opt/cachedeep/backups/api216-xss-20261128T133405Z/` |
| Scrub | 27 XSS rows neutralized; 120 legit promo codes kept |
| Sidecar | `cachedeep-opcpay` **healthy** (re-proved after store.js rebuild) |

## Proof (HTTP, session-minted)

Re-run 2026-11-28 ~21:50 Asia/Taipei via `mintSession` + `/tmp/api216-xss-prove.mjs`:

| Call | Result |
|------|--------|
| `POST /api/pay/redeem-record` `<svg…>` | **400** charset (`code_required`) |
| `POST /api/pay/redeem` `<img…>` | **400** `invalid_code` |
| `POST /api/pay/purchase` Idempotency-Key=`<svg…>` | **400** `idempotency_key_invalid` |
| `POST /api/pay/stripe/checkout` Idempotency-Key=`<svg…>` | **400** `idempotency_key_invalid` |
| unit `FEIYU666` | ok |

Also: FE `escapeHtml` on live admin.js (`api216b`); CSP enforce header (not Report-Only).

## Bugbot follow-ups (landed)

- Scrub intents: XSS-ish keys only (do not rename long legit tokens)
- `toConsoleOrder`: neutralize XSS-ish display ids only
- Extra admin sinks escaped: users / promo / redeem / signup-invite tables
- `openUserDrawer` facts + user usage tables escaped (`669989b`, live `api216c`)

## Residuals (waived at merge)

Fail-open admin, query-token, probe, trial remote-host header — fixed live by sibling **API-220** / **API-219**; waived out-of-PR at merge.

**Merge SHA:** `c584ed17f581eea4c4ad22174a22bf57c6cca8a0` (2026-11-28 22:04 Asia/Taipei)

## Files (store)

- `internal/opcpay-sidecar/lib/order-id-validate.js`
- `internal/opcpay-sidecar/lib/safe-id.js`
- `internal/cachedeep-web/public/volt/admin.js`
- `internal/caddy/Caddyfile` (+ `caddy-Caddyfile.prod`)
- `internal/opcpay-sidecar/scripts/scrub-xss-order-ids.mjs`

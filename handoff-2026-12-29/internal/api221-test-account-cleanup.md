---
cursor:
  subagentId: "bc-a6a1b236-d073-5f63-aade-6d5e4365cac3"
---

# API-221 — CacheDeep test-account + revenue-history cleanup

**Host:** `root@83.229.125.201` (`/opt/cachedeep/`)  
**Scope:** New API `one-api.db` users/tokens + opcpay-sidecar ledgers (`orders.json`, `intents.json`, `credits.json`, `free-cards.json`)  
**Policy:** Phase 1 prefer-disable; Phase 2 **hard-delete** disabled synthetics so Admin no longer lists them. Never touch Kyle ops / `xmidusa` / uid 10 / real customers. Never delete real customer **opcpay paid** orders. When unsure → list & keep.

## Protect (never disable)

| id | username | notes |
|----|----------|-------|
| 3 | kylelau339 | ops |
| 10 | kylelau340 | ops; sole real opcpay paid order kept |
| 43 | kylelau345 | ops |
| 72 | kylelau346 | ops |
| 77 | xmidusa | ops/partner — **account kept**; XSS/SQLi/smoke/deep999999 **ledger rows** scrubbed |

## Classifier (synthetic → disable)

Match any (case-insensitive where noted):

- `api*` username or `*smoke*` username
- email `@euploading.com` (signup farm)
- XSS username (`<>`, `script`, `onerror`, `javascript`)
- `uid_*` collision probes
- `cd(smoke|p|xv|usage|shot|settings|hash|api)*`
- `test*`, `@cachedeep.internal`
- harness: `shot*`, `flashfix*`, `w107_*`, `p8[a-z]*`, `ext-trial-system`

## Before (dry-run inventory)

### Users (`one-api.db`)

| bucket | count | notes |
|--------|------:|-------|
| Total users (not soft-deleted) | 162 | |
| Synthetic (classified) | **118** | api/euploading/xss/uid/cd* harness + shot/flash/p8/w107/ext-trial |
| Synthetic still **active** (status=1) | **91** | disabled in execute |
| Synthetic already disabled | 27 | left disabled; finance scrubbed |
| Protect | 5 | all active |
| Real today (QQ/163/gmail/icloud) | 14 | keep |
| Unsure keep (document, do not disable) | ~40 | dotted-gmail with usage, real QQ/163, etc. — see list below |

### Tokens on synthetic

- Active tokens on synthetic users: **49** (core set) → disable with users

### Sidecar finance

| ledger | total | scrub candidates | keep |
|--------|------:|-----------------:|------|
| `orders.json` | 420 | **~250+** (syn uids + XSS + SQLi probes + FAKE_PROBE/DEEP_TEST + smoke-settle + test codes MF_/MA_/MX_/VERIFY + orphan 999999/999001) | **1** real opcpay paid (`ord_opc_purchase_mwjcz6ar_*` → `cd_uid_10`); legit promo redeems (FEIYU666/KYLE108/CD108LIVE/FEIYU6767/WELCOME15) on **non-synthetic** uids |
| `intents.json` | 100 | smoke / xss / deep999999 / probe / syn-uid intents (~40+) | real `purchase_*` / `stripe_*` for protect/real |
| `credits.json` creditedKeys | 278 | smoke-settle + welcome/promo keys for syn uids (~220) | protect/real welcome+promo+purchase keys |
| `credits.json` users | 116 | syn `cd_uid_*` + orphan smoke `cd_uid_4` | protect/real |
| `free-cards.json` | small | entries with `"smoke": true` | non-smoke |

**Pollution highlights**

- ~28 `xsscode_*` redeem notes (incl. on protect uid 77)
- ~150 SQLi redeem strings on uid 77 (`EXTRACTVALUE` / `GTID_SUBSET` / `CAST`…)
- Intent `v_pack30_deep999999_*` on `cd_uid_77` (scrub row, keep user)
- Smoke settle order `ord_opc_smoke-settle-1794758465` + creditedKey (not a real customer payment)
- Only **one** production paid opcpay order: Kyle uid 10

### Unsure KEEP (not disabled)

Examples left enabled because they look production-like or ambiguous:

- Real mail + usage: `122222222`, `goldentang`, `yair`, `el.i.x…`, `le.dao008`, `mama`, `wuming123abc`, `xjz1128`, `xiaopchong`, `qiaozhilaoge`, `agen77`, `ste`, `twm`, `yiye`, today’s QQ/163/gmail/icloud cohort (`abu`…`43880`), etc.
- `ximdusa` (uid 76) — distinct from protect `xmidusa`; real QQ — keep
- Dotted-gmail cohort with non-zero `used_quota` — keep (could be customers; not euploading)

## Planned actions

1. Snapshot: copy `one-api.db` + sidecar JSON → `/opt/cachedeep/backups/api221-<ts>/`
2. Disable synthetic users (`status=2`), zero `quota`, disable their tokens (`status=2`)
3. Quarantine (not hard-delete live files): move scrubbed order/intent/credit/free-card rows into `data/quarantine/api221-<ts>/`
4. Rewrite live ledgers without scrubbed rows; stamp `scrubbedAt` / `api221`
5. Verify: protect still active; real paid order present; opcpay container healthy; remaining active users look production-like

## After (executed 2026-11-28 22:35–22:36 Asia/Taipei)

**Backup:** `/opt/cachedeep/backups/api221-20261128-223546/`  
**Quarantine:** `/opt/cachedeep/opcpay-sidecar/data/quarantine/api221-20261128-223546/` (+ pass2 `api221-pass2-20261128-223645/`)

| metric | before | after |
|--------|-------:|------:|
| Active synthetic users | 91 | **0** |
| Disabled synthetic users | ~27 | **118** (all classified) |
| Active tokens on synthetic | 55 | **0** |
| Active users (all) | ~135 | **44** (protect + production-like) |
| Orders live | 420 | **11** |
| Orders quarantined | — | **409** (361 pass1 + 48 pass2) |
| Intents live | 100 | **51** |
| Intents quarantined | — | **49** |
| CreditedKeys live | 278 | **50** |
| Credit users live | 116 | **42** |
| XSS / deep9999 / smoke in live ledgers | present | **0** |
| Real opcpay paid kept | 1 | **1** (`ord_opc_purchase_mwjcz6ar_0deyqaf9` → `cd_uid_10`) |
| Protect accounts still enabled | 5 | **5** (status=1) |

Live orders remaining = legit promo redeems only (`FEIYU666`×4, `KYLE108`×3, `CD108LIVE`×2, `WELCOME15`×1) + Kyle’s paid OPCPay order.

## Proof

```text
curl http://127.0.0.1:8790/health
→ {"ok":true,"service":"opcpay-sidecar","stripe":{"configured":true,"stripe_ready":true}}
docker: cachedeep-opcpay health=healthy; new-api health=healthy
euploading_active=0  api*_active=0  synthetic_leaks_still_active=[]
xss_left=0  deep999_left=0  smoke_ck=[]  smoke/xss/probe intents=[]
```

Remaining active users (44 at phase-1; +`qq7` after) are protect + real-looking QQ/163/gmail/icloud / dotted-gmail with usage — no `@euploading.com`, no `api*`/`cdp*`/`uid_*`/XSS usernames.

## Phase 2 — hard-delete disabled synthetics (2026-11-28 23:32 Asia/Taipei)

Kyle still saw disabled test rows in Admin (`api209d2170`, `api209c1858`, `api209c1776`, `api209b8019`, `api209t67677`, ids 166–170). Prefer-disable left them listed.

**Action:** `DELETE` all **118** users from API-221 synthetic quarantine list (status=2 only), plus related `tokens` / `user_sessions` / auth bindings. Protect IDs never in delete set.

| metric | after phase 1 | after hard-delete |
|--------|--------------:|------------------:|
| Total users | 162 (118 disabled) | **45** |
| Disabled users | 118 | **0** |
| `api209*` rows | 5 (disabled) | **0** |
| Admin `/api/user` total | — | **45** |
| Admin search `api209` / `api209d2170` / `smoke` / `euploading` | — | **0 hits** |
| Protect still enabled | 5 | **5** |

**Backup:** `/opt/cachedeep/backups/api221-harddelete-20261128-233246/one-api.db`  
**Quarantine manifest:** `/opt/cachedeep/opcpay-sidecar/data/quarantine/api221-harddelete-20261128-233246/` (`deleted-users.json`, `summary.json`)

### Admin proof

```text
GET /api/user/?p=0&page_size=100  → total=45, api*/api209*=[] , disabled=[]
GET /api/user/search?keyword=api209        → 0
GET /api/user/search?keyword=api209d2170   → 0
GET /api/user/search?keyword=api209c1858   → 0
GET /api/user/search?keyword=api209b8019   → 0
ids 166–170 present in Admin list → []
protect {3,10,43,72,77} still status=1
opcpay + new-api health=healthy
```

Ledger quarantine from phase 1 unchanged (orders/intents/credits already scrubbed).

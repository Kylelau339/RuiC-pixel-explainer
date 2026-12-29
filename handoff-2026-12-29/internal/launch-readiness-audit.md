---
cursor:
  subagentId: "bc-77239ea7-1c17-5aba-b177-825e69340d4f"
---

# CacheDeep launch readiness audit (read-only)

Sources: `/cursor/stores/self/preferences.md`, `docs/vps-live.md`, `docs/free-card-billing.md`, `docs/announce-promo.md`, `docs/opcpay-integration.md`, `docs/customer-dashboard-plan.md`, `docs/routing-sidecar-plan.md`, recent `internal/*ship*.md`. No live VPS probe this pass.

## Verdict

**Not go-live for a real paying API call.** Auth/pay/promo/free-card rails are largely shipped; **upstream DeepSeek channels + live New API ratio proof are missing.** Eco/vision routing is product copy + stub only.

## Checklist

### Public model vs eco/vision routing

| Item | Status |
|------|--------|
| Public id only `deepseek-v4.1-flash` on site/docs/console | **DONE** |
| `deepseek-v4.1-flash-eco` not public | **DONE** (prefs lock) |
| Eco / vision / ComplexityScore routing on the request path | **MISSING** — stub only at `/cursor/stores/self/internal/admin-bff/sidecar/`; not on VPS in front of New API (`docs/routing-sidecar-plan.md`, `internal/routing-sidecar-ship.md`) |
| Landing copy “routing stays on the server” | **MISLEAD** — claims live behavior that is not deployed |

### New API pricing (ratios vs visual)

| Item | Status |
|------|--------|
| Locked visual list `$0.15 / $0.003 / $0.60` + headline | **DONE** — `volt/pricing.json`, docs table |
| Locked base ratios `model_ratio=0.15`, `completion_ratio=4`, `cache_ratio=0.02`, sell via `group_ratio≈0.5` | **LOCKED in prefs/docs** — **not proven set in live New API** |
| Promo `CacheRatio[flash]=0` when `cacheHitFree` | **PARTIAL** — override file + UI; `site.json` still records sync failure when token was unset; token later present (`newapi-admin-token-ship.md`) but **no ship note that ratios/channels were applied** |
| Postgres/Redis production DB | **MISSING** — still SQLite (`docs/vps-live.md`) |

### Auth / email / Turnstile / OPCPay / Deep

| Item | Status |
|------|--------|
| Domain + HTTPS + static site on VPS | **DONE** |
| Register / verify / login → New API (demo dropped) | **DONE** (`real-auth-ship.md`) |
| Resend `noreply@cachedeep.com` verified | **DONE** |
| Turnstile domains + `turnstile_check` | **DONE** (wipe-promo / user-wipe docs; real-auth note is stale) |
| Deep unit UI (1 Deep = $0.1) | **DONE** |
| OPCPay sidecar + packs + console purchase poll | **DONE** (product discovery live; **real Alipay charge not exercised**) |
| OPCPay settle → New API wallet credit | **DONE in code** + admin token now present |
| Stripe | **MISSING** (stub only) |
| Root admin | **LIKELY DONE** after wipe — PAT owner user id 3 root (`newapi-admin-token-ship.md`); older wipe docs still say `setup: false` |

### Free card + admin token

| Item | Status |
|------|--------|
| Server entitlements + activate APIs | **DONE** |
| Post-credit rebate job | **DONE** (timer running per token ship) |
| `CD_NEWAPI_ADMIN_TOKEN` present | **DONE** (`admin_token_present: true` — supersedes free-card-ship blocker) |
| End-to-end invitee pay ≥50 Deep → inviter card → rebate | **UNPROVEN** (no real paid invite smoke) |

### Console still mock

| Piece | Status |
|-------|--------|
| Auth / keys / balance from New API | **LIVE** |
| OPCPay credits path | **LIVE** (sidecar) |
| Free cards from sidecar | **LIVE** |
| Redeem codes | **MOCK** |
| Admin +$5 credit button | **MOCK** |
| Stripe checkout | **STUB** |
| Inbox badge | **STUB** |
| Usage charts / invitee list | **Weak / empty until real logs** |
| `docs/customer-dashboard-plan.md` | **STALE** — still says Phase 1–6 mock / OPCPay “wire later” |

### Docs / landing consistency

| Item | Status |
|------|--------|
| Docs Base URL `https://api.cachedeep.com/v1` | **DONE** |
| One model + Deep + hit-free promo copy | **DONE** on docs/announce |
| `docs/frontend-status.md` still Vercel “production” | **STALE** |
| `docs/roadmap.md` still “Next = buy VPS” | **STALE** (VPS already live) |
| `docs/vps-live.md` “root wizard still needed” | **PARTIALLY STALE** vs admin-token ship |
| `internal/invite-freecard-billing-explore.md` | **STALE** (pre–free-card ship) |
| Landing still markets server-side text/image routing | **INCONSISTENT** with stub-only sidecar |

## Hard blockers — first real paying user API call

1. **DeepSeek upstream channel(s) not confirmed configured** — `docs/vps-live.md`: “Still needed: … DeepSeek channels”. Without a working channel, key + Deep balance cannot complete `/v1/chat/completions`.
2. **Live New API `ModelRatio` / `CompletionRatio` / `CacheRatio` / group ratios not verified** against locked `$0.15/$0.003/$0.60` (and promo `CacheRatio=0`). Visual pricing ≠ billing until options match.
3. **Eco/vision routing not required for a dumb single-channel go-live**, but marketing promises it — either ship a single vision-capable channel and soften copy, or deploy the sidecar.
4. **Real money path unproven** — OPCPay PAID → New API quota never smoke-tested with a real charge; first payer is the first proof.
5. Soft (not call-blocking): SQLite not PG/Redis; Stripe absent; console redeem/inbox still fake; stale plan docs.

## Ordered go-live cut

1. Confirm/add DeepSeek channel(s) for `deepseek-v4.1-flash`.
2. Set + verify ratios; sync promo `CacheRatio` with admin token.
3. One paid top-up → balance on New API → create key → real `/v1` completion.
4. Decide: single channel now vs deploy routing sidecar before public claim.
5. Refresh stale docs (`customer-dashboard-plan`, `frontend-status`, `roadmap`, `vps-live` root line).

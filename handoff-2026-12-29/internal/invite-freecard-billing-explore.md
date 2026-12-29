---
cursor:
  subagentId: "bc-e4d1e4db-a313-5f77-a645-90495cc9227a"
---

# Invite freeCards / per-user cache-hit free — explore

Read-only. Scope: `internal/frontend-template`, `internal/opcpay-sidecar`, `docs/`, related admin-bff + config.

## Verdict

**命中換存 3 日免計卡 is UI/localStorage only.** Grant is a no-op; activate mutates browser state; nothing hooks New API billing per user. The **only real New API billing hook** in-repo is the **global** launch promo `CacheRatio[deepseek-v4.1-flash]=0` via site-config — not invite freeCards.

---

## 1. Current grant / activate flow

| Step | Behavior | Storage |
|------|----------|---------|
| Program config | Hardcoded `INVITE_PROGRAM` (`activeType: cache_hit_free_3d`, min $5, 180d claim, 3d window) | Client constant — not Admin API |
| Invite code | New API `aff_code` → `inviteCode`; signup can pass `aff_code` | Server (New API) for code; invitee list empty |
| Grant | `maybeGrantInviteReward` is **explicit no-op** | — |
| Card list | `user.freeCards` rendered; **no writer** creates `{id,grantedAt,claimBy,status:"held"}` | Would be `liveUser` in localStorage |
| Activate CTA | `held` → `active`, set `activatedAt` / `endsAt=+3d` | **localStorage only** (`cachedeep-console-v4` → `liveUser`) |
| Refresh | `refreshFromApi` → `mapSelfToConsoleUser` sets `freeCards: []`, `invitees: []` | **Wipes** any local card state |

**Key files**

- `/cursor/stores/self/internal/frontend-template/volt/console-app.js` — `INVITE_PROGRAM` L81–86; `STORE`/`load`/`save` L75–98; `userRecord` freeCards stub L136; `refreshFromApi` L143–171 (replaces liveUser); `renderInvite` L1040–1090; `maybeGrantInviteReward` L1159–1162; activate click L1637–1654; OPCPay PAID → `maybeGrantInviteReward` L971
- `/cursor/stores/self/internal/frontend-template/volt/console-api.js` — `mapSelfToConsoleUser` always `freeCards: []`, `invitees: []` L327–332
- `/cursor/stores/self/internal/frontend-template/console.html` — invite panel + `#freeCardMount`
- Product intent (not implemented): `/cursor/stores/self/docs/customer-dashboard-plan.md` L39–72, L63–64

**localStorage vs server:** activate/grant path is **localStorage UI**. Auth/keys/balance are New API; freeCards are not.

---

## 2. Does OPCPay credit/topup trigger invite reward grant?

**No.**

| Layer | On PAID |
|-------|---------|
| Sidecar `settlePaid` | `creditDeep` → sidecar `credits.json` + finance order only. No invite, no freeCard, no New API quota. |
| Console poll | Updates local `balance` / `orders` / `firstTopupUsd`, then calls no-op `maybeGrantInviteReward`. |
| New API wallet | Still **not** credited (ship note: ledger local until top-up API wired). |

Files: `/cursor/stores/self/internal/opcpay-sidecar/lib/store.js` L90–186; `/cursor/stores/self/internal/opcpay-deep-topup-ship.md` L36; console-app OPCPay PAID block ~L936–971.

Redeem / admin credit also call the same no-op after bumping `firstTopupUsd` — and those credits are **mock** (`console-payments.js` L161–206).

---

## 3. Feasible ways to zero cache-hit cost for ONE user for 3 days

Formula (documented): `cache_hit_cost ∝ model_ratio × cache_ratio × group_ratio`.

| Approach | Per-user? | Hit-only? | Conflict |
|----------|-----------|-----------|----------|
| **A. Global `CacheRatio=0`** (existing promo) | No — all users | Yes (miss/out unchanged) | Site-wide; zeros public pricing via `site-announce.js`; **wrong tool for invite card** |
| **B. Move user to a special `group_ratio`** | Yes | **No** — scales miss + hit + output | Cheapens everything; cannot set hit=0 while keeping miss/out |
| **C. Post-credit / rebate** during active window | Yes | Yes (credit back hit quota) | Needs usage ingest + ledger; real $0 UX lag; no visual list-price conflict |
| **D. Client activate + lime chip only** (current) | Fake | Fake | Usage `u.freeCard` / site promo chip — **not** New API deduct |
| **E. Channel Prompt Cache Ratio** | Channel-wide, not user | Hit-ish | Same global/scope problem |

**Recommendation for real invite card:** treat freeCards as **server entitlements**; on activate, run a **time-boxed post-credit** (or pre-adjust quota) job — do **not** flip global `CacheRatio`. Keep launch promo (`promo.cacheHitFree`) as the separate all-users product.

---

## 4. Exact files to change for a real implementation

**Entitlement + grant (server)**

- `/cursor/stores/self/internal/opcpay-sidecar/lib/store.js` — on first top-up ≥ $5 for invitee, grant card to **inviter** (or document who receives); persist cards
- `/cursor/stores/self/internal/opcpay-sidecar/server.js` — APIs: list/activate freeCards; wire settle → grant; later New API quota top-up
- New: entitlement JSON (e.g. under sidecar `data/`) or Admin BFF store

**Invite program admin**

- `/cursor/stores/self/internal/admin-bff/server.js` + `lib/store.js` — active reward type + free-card ledger (today only rebate invite stubs L277–316)
- `/cursor/stores/self/docs/admin-openapi.yaml` — free-card / program shapes beyond rebate invites
- `/cursor/stores/self/internal/frontend-template/volt/admin.js` + `admin.html` — Admin pick `cache_hit_free_3d` vs `rebate_5` (today hardcoded client-side)

**Console**

- `/cursor/stores/self/internal/frontend-template/volt/console-app.js` — replace no-op grant; activate → POST server; merge freeCards across `refreshFromApi`
- `/cursor/stores/self/internal/frontend-template/volt/console-api.js` — stop hardcoding empty freeCards; fetch entitlements
- `/cursor/stores/self/internal/frontend-template/volt/console-payments.js` — real redeem path if used as invite gate

**Billing enforcement (pick one; not CacheRatio-per-user)**

- Sidecar/BFF: windowed post-credit from New API usage logs → `/api/user` quota adjust
- Optional New API group move only if product accepts miss/out also discounted (usually **reject**)

**Do not reuse for per-user invite**

- `/cursor/stores/self/internal/opcpay-sidecar/lib/site-config.js` `syncNewApiCacheRatio`
- `/cursor/stores/self/internal/config/billing-override.json`
- `/cursor/stores/self/internal/config/site.json` `promo.cacheHitFree`

**Docs to update when shipping**

- `/cursor/stores/self/docs/customer-dashboard-plan.md`, `/cursor/stores/self/docs/announce-promo.md` (separate global vs invite), `/cursor/stores/self/preferences.md`

---

## 5. Gaps / mocks still present

1. `maybeGrantInviteReward` = no-op; **zero** `freeCards.push` / grant writers in repo  
2. Activate = localStorage only; refresh clears cards  
3. `INVITE_PROGRAM` not from Admin; Admin BFF invites = **rebate_ratio stubs** only  
4. OPCPay PAID ≠ New API wallet credit ≠ invite grant  
5. Redeem / admin credit / Stripe = mock/stub  
6. Usage “免計” = `promo.cacheHitFree` **or** `u.freeCard` on mock usage rows — cosmetic  
7. Global promo hook real only with `CD_NEWAPI_ADMIN_TOKEN`; else override file only (`site.json` last_error)  
8. Plan text (`customer-dashboard-plan.md`) still describes intended lifecycle as if backend exists — it does not  

**Contrast:** Global「命中完全不計費」is a shipped product path (`site-config` → `CacheRatio`). Invite「3 日免計卡」is not that path and has no per-user New API hook.

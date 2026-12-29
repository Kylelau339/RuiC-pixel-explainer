---
cursor:
  subagentId: "bc-c3ac475b-b82f-540d-89af-fed6a11cfc36"
---

# Signup → wallet / Deep credit (today)

## Verdict

**No automatic welcome Deep on new account.** Registration creates a New API user (quota from New API defaults — store docs never set a welcome amount). Wallet Deep only arrives via **paid settle**, **redeem codes**, or **admin credit**. Invite grants a **free card / rebate to the inviter** after invitee top-up ≥ 50 Deep — not Deep to the new user at signup.

## Signup → credit path (files)

### 1. Auth / register (creates account; no Deep credit)

| Step | Path |
|------|------|
| Captcha + OTP send | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/opcpay-sidecar/server.js` (`/api/auth/*`, esp. `/send-verification`) |
| Auth UI / mail | `…/internal/frontend-template/volt/console-auth.js` (live mirror: `…/internal/cachedeep-web/public/volt/console-auth.js`) |
| Signup → pending → verify → register | `…/volt/console-app.js` (`signupForm` → `savePendingRegister` → `verifyForm` → `registerUser` → `loginUser`) |
| New API register client | `…/volt/console-api.js` → `POST /api/user/register` (+ optional `aff_code`) |
| Contract | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/backend-api-contract.md` |
| Ship notes | `…/internal/real-auth-ship.md`, `…/docs/auth-mail-preference.md`, `…/docs/captcha-cn.md` |

Sidecar owns captcha/OTP proxy only. **Register hits New API directly** — no sidecar credit hook on success.

### 2. New API quota ledger

| Item | Path / value |
|------|----------------|
| `QuotaPerUnit` | 500000 quota = 1 USD (`docs/backend-api-contract.md`, `docs/backend-runbook.md`) |
| Credit helper | `…/internal/opcpay-sidecar/lib/newapi.js` — `QUOTA_PER_DEEP`, `creditNewApiDeep` → `POST /api/user/manage` `add_quota` |
| Self balance | `GET /api/user/self` → `quota` / `used_quota` |

### 3. How Deep actually gets credited today

| Source | Trigger | Files |
|--------|---------|-------|
| OPCPay / Stripe top-up | `settlePaid` on PAID | `…/lib/store.js` `settlePaid` → `creditDeep` + `creditNewApiDeep` |
| Redeem code | User redeems in console | `console-api.js` `redeemTopupCode`; order history `POST /api/pay/redeem-record` (`store.js`) — e.g. smoke `WELCOME15` = 15 Deep (manual code, not auto) |
| Admin credit | Admin UI | `server.js` `POST …/credit` → `creditNewApiDeep` |
| Invite grant | Invitee **cumulative top-up ≥ 50 Deep** | `settlePaid` → `grantOnFirstTopup` in `…/lib/free-cards.js`; docs `…/docs/free-card-billing.md` — card/rebate to **inviter**, not signup wallet |

## Welcome credit?

**None auto-granted.** No `QuotaForNewUser` / welcome-Deep wiring in store docs or sidecar. `welcomeBanner` in console is UI chrome only. Closest promo artifact: one-off redeem smoke `WELCOME15` (`internal/api88-invite-friends-redeem-ship.md`).

## Deep ↔ New API USD

**Locked: 1 Deep = 0.1 USD** ledger.

- Docs: `docs/deep-credit.md`, `preferences.md`
- Code: `USD_PER_DEEP = 0.1`; `QUOTA_PER_DEEP = 500000 × 0.1 = 50000`
- Display: Deep = USD × 10; console hides USD

So **1.5 Deep = $0.15 USD = 75_000 quota points**.

## Safest place to auto-grant 1.5 Deep

**Do not** credit from the browser after `registerUser`.

**Preferred (CacheDeep-owned, matches existing credit machinery):**

1. Add a **sidecar-only** idempotent welcome credit (reuse `creditNewApiDeep`), key e.g. `welcome:<newApiUserId>`, amount `1.5`.
2. Call it only after a real New API user id exists — either:
   - **Proxy register through sidecar** (captcha already there; register currently bypasses sidecar), or
   - **Authenticated one-shot** `POST /api/auth/welcome-credit` (or `/api/pay/…`) after login, gated by session + “never credited” store flag.
3. Keep grant **server-side** with the same admin token path as top-ups (`CD_NEWAPI_ADMIN_TOKEN`).

**Alternative (stock New API):** system “new user quota” if ops sets it in New API admin — **not documented/configured in this store**; harder to keep Deep-unit + idempotency/audit aligned with sidecar finance.

**Avoid:** FE-only credit; crediting on OTP send (before account); tying welcome Deep to invite without threshold (invite already waits for paid top-up).

## Abuse risks noted in docs / code

| Risk | Where |
|------|--------|
| Signup spam / bot farms | Mitigated today: captcha (Turnstile/puzzle), email OTP, 60s cooldown (`docs/captcha-cn.md`, `docs/auth-mail-preference.md`) — **adding wallet credit raises value of farming accounts** |
| Invite farming | Intentionally **not** on bare register; needs first cumulative top-up ≥ 50 Deep (`docs/free-card-billing.md`, `preferences.md`) |
| Self-invite | Blocked: `inviterUserId === inviteeUserId` → `no_inviter` (`free-cards.js`) |
| Free-ride on hit-free windows | Users max prefix reuse during global `CacheRatio=0` / free-card windows while OD still pays (`internal/lower-cache-hit-rate.md`) |
| Double credit | Paid path uses idempotency keys (`settlePaid` / `creditedKeys`); welcome grant must do the same |
| Redeem vs welcome confusion | `WELCOME15` is a **redeem code**, not signup auto-grant |

No dedicated “welcome-credit abuse” doc exists — risks above are the closest written guidance.

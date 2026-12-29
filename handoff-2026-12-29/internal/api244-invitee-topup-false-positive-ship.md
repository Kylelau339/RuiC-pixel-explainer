---
cursor:
  subagentId: "bc-698aad0b-1351-504b-b780-43bd14a2eba5"
---

# Ship: API-244 — First top-up without invite (false positive audit)

Updated: 2026-12-06 (Asia/Taipei) · **LIVE patched** · PR open (do not merge until Kyle OK)

## Verdict

Kyle is seeing the **universal organic +10** (`first_topup_bonus`) labeled as「首充獎勵」, **not** a true invitee +5 without inviter.

| Ledger key | LIVE count | False positives (no inviter bind) |
|------------|------------|-------------------------------------|
| `invitee_first_topup:*` | **0** | — |
| `invite_success_invitee:*` | **0** | — |
| `invite_success_inviter:*` | **0** | — |
| `first_topup_bonus:*` | **2** | **0** (both organic by design; `inviter_id=0`) |

Invite ladder `relations` / `qualifications` also empty. Free-card grants empty.

## Samples (no secrets)

| uid | username | email | inviter_id | grant | deep | notes |
|-----|----------|-------|------------|-------|------|-------|
| 68 | xiaopchong | z6e@qq.com | 0 | `first_topup_bonus:68` | +10 | Paid 30+30; crossed ≥50 on 2nd OPCPay. Outbox organic. |
| 184 | mk69 | 342026267@qq.com | 0 | `first_topup_bonus:184` | +10 | Paid 100 once. Outbox organic. |

## Clawback candidates

**None requested / none warranted for invitee +5** (zero invitee grants).

Organic +10 for uid 68 / 184 match locked prefs (all paid users ≥50). **Do not clawback** unless Kyle redefines organic +10. Amounts: **+10 Deep each**.

## Root cause

1. Prefs intentionally grant `first_topup_bonus` +10 to **all** paid users at ≥50 — invite-independent.
2. Order / console copy used「首充獎勵」, which reads like invite-gated「被邀請／首充邀請」reward.
3. Grant path could previously treat **outbox payload `inviter_id` alone** as an inviter when New API confirmed `inviter_id≤0` (invent risk). No LIVE false +5 observed, but hardened.

## Fix (surgical)

| Change | Detail |
|--------|--------|
| `lib/invite-qualify.js` `pickInviterAfterResolve` | When remote confirms organic, only local `active`/`bound` signup bind may still qualify. **Payload alone → organic**. |
| `lib/first-topup-bonus.js` | New order label/note:「首次付費獎勵（全員）」 |
| Console `dictionaries.js` | `rt.order.firstBonus` → 首次付費獎勵 / First paid bonus (all users) |
| LIVE `orders.json` | Relabeled 2 historical `first_topup_bonus` rows (display only; balances untouched) |
| Docs | `docs/invite-ladder/rules.md`, `opcpay-sidecar/README.md` |

**Not touched:** `server.js` Admin detectors (API-242), disposable denylist (API-188). Parallel Ops detectors work (bc-94c58540) left alone.

## LIVE status

| Check | Result |
|-------|--------|
| Backup | `/opt/cachedeep/backups/api244-20261206T133314Z` |
| Rebuild | `cachedeep-opcpay` **healthy** |
| Health | `https://cachedeep.com/api/pay/health` ok |
| In-container pickInviter | payload-only → `{kind:"organic"}`; remote id → inviter |
| Detectors route | still present; public `/api/admin/detectors` → 401 missing_session |
| Denylist module | present in image (`euploading` matches) |
| FE dict | `/opt/cachedeep/frontend-live/volt/dictionaries.js` patched (+ `.bak-api244`) |

## Smoke

`node scripts/smoke-invite-ladder.mjs` → `SMOKE_OK` including API-244 assertions (payload ignored; local bind still wins).

## Repo

Branch `cursor/invitee-topup-inviter-gate-eba5` on RuiC-pixel-explainer (do not merge until review).

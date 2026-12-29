# Invite Ladder — Integrity QA (API-205 / Agent6)

**Agent:** bc-c9b6d8fe-a8da-56d7-aabe-95856a5e974a  
**Verified:** 2026-11-28 13:50 Asia/Taipei  
**Scope:** Defensive product QA on Project store overlay `internal/opcpay-sidecar/` against frozen `docs/invite-ladder/` contracts. No live customer traffic, no destructive prod writes.  
**Authority:** `FREEZE.md` · `openapi.yaml` · `acceptance.md` · `idempotency.md` · `rules.md`

## Verdict

**PASS** — all five assigned integrity controls match frozen contracts on the overlay.

| # | Control | Result |
|---|---------|--------|
| 1 | Bind rejects self / already-bound / invalid·revoked codes | **PASS** |
| 2 | Summary returns only allowed fields + sync_state | **PASS** |
| 3 | Ledger idempotency under double settle / double qualify | **PASS** |
| 4 | `hitCardEnabled` stays false; no new hit-card grants | **PASS** |
| 5 | Authz: summary/bind require signed-in self; no cross-user reads | **PASS** |

---

## 1. Bind rejects (OpenAPI / acceptance A2–A8)

**Surface:** `lib/invite-ladder.js` `bindInvite` · `POST /api/pay/invite/bind` (`server.js`)

| Case | Expect | Evidence |
|------|--------|----------|
| Self-invite | `400` `INVITE_SELF_INVITE` | Harness: same uid as code owner → reject. Smoke `smoke-invite-ladder-agent3.mjs` same. |
| Already bound (same code) | `200` `status=already` | Natural key `invite_bind:<inviteeId>`; harness + Agent3 smoke. |
| Already bound (other code) | `400` `INVITE_ALREADY_BOUND` | Harness + Agent3 smoke. |
| Unknown code | `404` `INVITE_CODE_INVALID` | Harness + Agent3 smoke. |
| Revoked / non-active code | `404` `INVITE_CODE_INVALID` | `resolveInviteCode` only returns `status=active`; revoked → null → generic invalid (anti-enum). Phase 1 has no separate invite-code TTL; revoked covers “expired/unusable”. |
| Bind after paid Deep > 0 | `400` `INVITE_BIND_WINDOW_CLOSED` | Kyle D1 via `paidCumulativeDeep`; harness + Agent3 smoke. |
| Body reward pollution (`amount`, etc.) | `400` `INVITE_BODY_INVALID` | Harness + Agent3 smoke. |
| Ops `FEIYU6767` | `404` `INVITE_CODE_INVALID` | Not an invite relation (Agent3 smoke). |

---

## 2. Summary field contract (R4 / H1)

**Surface:** `buildInviteSummary` / `getInviteSummary` · `GET /api/pay/invite/summary`

Success payload keys (exact):

```text
ok, success_count, next_tier_remaining, invite_link, sync_state
```

- OpenAPI `InviteSummaryResponse` `additionalProperties: false` honored in builders (no invitees, ledger, cards, rankings).
- `sync_state` ∈ `{ready, syncing, error}`.
- `invite_link` is HTTPS on `cachedeep.com` / `www` (`/console/?invite=tok_…`); no client-forged reward query params.
- Server comment + send path returns builder object only (no merge of extra admin fields).

Harness checked `Object.keys(summary)` length 5 with zero extras.

---

## 3. Ledger idempotency (R6 / D1–D2)

**Surface:** `lib/invite-qualify.js` · keys per `idempotency.md`

| Key | Double-settle / replay | Evidence |
|-----|------------------------|----------|
| `invite_qualify:<inviteeId>` | One qualification row; second settle `already` | Harness: first qualify then duplicate settle → `already=true`; concurrent `Promise.all` → one qual, one inviter +5 posted |
| `invite_success_inviter:<inviteeId>` | Single ledger `posted` | Harness: count=1 after double settle + `grantLadderReward` replay (`already=true`) |
| `invite_success_invitee:<inviteeId>` | Single ledger `posted` | Same |
| Claim protocol | `claimed` → `completed`; in-flight no double credit | `grantLadderReward` Phase A lock |

Agent2 smoke (`smoke-invite-ladder.mjs`) also confirmed first qualify + idempotent re-settle + dual +5 before its unrelated late refund assertion (see residuals).

---

## 4. Hit card OFF (Kyle D3 / F1–F2)

| Check | Evidence |
|-------|----------|
| `defaultInviteProgram` / `normalizeInviteProgram` force `hitCardEnabled: false` | Even when JSON file writes `true`, `readInviteProgram()` returns `false` |
| `mergeInviteProgram({ hitCardEnabled: true })` | Still writes `false` |
| `publicInviteProgram()` / `inviteFeatureFlags()` | Hard-coded `hitCardEnabled: false` |
| `grantOnFirstTopup` with normalized program | `INVITE_HIT_CARD_DISABLED` / `hit_card_disabled`; no grant row for fresh invitee |
| settlePaid path | Always passes `program = readInviteProgram()` into `grantOnFirstTopup` |
| Ladder ledger | No `invite-card:*` idempotency keys written |

**Residual (defense-in-depth, not product-path fail):** `grantOnFirstTopup` trusts `opts.program` if a caller bypasses normalize and passes `hitCardEnabled: true`. Production settle uses `readInviteProgram()` only — locked off.

---

## 5. Authz (H2 / OpenAPI security)

| Endpoint | Control | Evidence |
|----------|---------|----------|
| `GET /invite/summary` | Session required → `401` `AUTH_REQUIRED`; ignores `user_id` query (“self only”) | `server.js` ~3022–3062; summary keyed solely by `session.userId` → `toNewApiUserId` |
| `POST /invite/bind` | Session required; `inviteeId: session.userId` only (not body) | `server.js` ~3100–3170; distance ~1297 chars from route to bind call |
| Lib bind without user | `401` `AUTH_REQUIRED` | Harness |
| Cross-user summary | Separate `inviterId` yields independent link/count; no shared leak surface | Harness H2 |
| Client “claim reward” | No invite-ladder claim route | Only legacy `/trial/claim` (device trial), unrelated |

---

## How verified

1. Static review of overlay: `invite-ladder.js`, `invite-qualify.js`, `invite-program.js`, `free-cards.js`, `store.js` settle hook, `server.js` invite routes.
2. Existing smokes: `node scripts/smoke-invite-ladder-agent3.mjs` → **all pass**.
3. Focused Agent6 harness (tmp dirs under `/tmp/cd-invite-qa6-*`): bind/summary/hitCard/idempotency/authz markers — **PASS** on assigned controls.
4. Concurrent double-qualify: one qualification, one inviter ledger row `posted` (+5).

No GitHub PR: store overlay only (same pattern as Agents 2–3). No VPS / prod mutation.

---

## Residuals (non-blocking for this QA gate)

1. **Agent2 smoke late fail:** `smoke-invite-ladder.mjs` asserts tier ledger stays `posted` after freezing invitee `102`, but that revoke drops `success_count` to 2 (`< 3`), so freeze correctly freezes the tier row. Test sequence mismatch vs acceptance E2 anti-hole (when count still ≥ tier). Product freeze logic matches rules; smoke needs fix — out of Agent6 bind/summary/authz scope.
2. **`grantOnFirstTopup` program trust:** see §4 residual; recommend optional hard `normalizeInviteProgram(opts.program)` inside grant for belt-and-suspenders (not required to pass D3 while settle uses normalize).
3. **Invite-code expiry:** Phase 1 state machine is `active|revoked|exhausted` only; unusable codes map to generic `INVITE_CODE_INVALID` per OpenAPI anti-enum — acceptable.

---

## Sign-off

Assigned integrity controls **1–5: PASS**. Overlay matches frozen OpenAPI + Kyle D1/D3 locks for bind, summary, ledger keys, hit-card off, and session authz.

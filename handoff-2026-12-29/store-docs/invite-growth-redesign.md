# Invite growth redesign — CacheDeep

**Status:** plan only. **Do not ship code** until Kyle picks **A / B / C** (or a hybrid).  
**Task:** API-198 · 2026-11-28 (Asia/Taipei)

Related (live / prior plans): [`free-card-billing.md`](./free-card-billing.md) · [`invitee-first-topup-reward-plan.md`](./invitee-first-topup-reward-plan.md) · [`first-topup-bonus-plan.md`](./first-topup-bonus-plan.md) · [`anti-abuse-signup.md`](./anti-abuse-signup.md)

---

## 1. Current system (baseline)

| Piece | Live rule |
|-------|-----------|
| Signup welcome | New account **1 Deep** once |
| Ops signup code `FEIYU6767` | **5 Deep** instead of 1.5 (CacheDeep-only; not New API `aff`) |
| Invite bind | Register with inviter `aff_code` / `?invite=` → New API `inviter_id` |
| Gate (paid only) | Invitee **OPCPay + Stripe** cumulative Deep first crosses **≥ 50** |
| Inviter reward | **命中換存卡** once per invitee (`invite-card:<inviteeId>`) — 3-day cache-hit input free after activate |
| Invitee reward | **+5 Deep** once (`invitee_first_topup`) |
| Organic first top-up | Any account paid ≥ 50 → **+10 Deep** once (`first_topup_bonus`); stacks with invitee +5 |
| Packs (CNY) | **30→¥20**, **50→¥33.5**, **100→¥66**, **500→¥330**, **1000→¥665** |
| Unit | **1 Deep = $0.1** ledger; UI shows Deep only |

**Console Invite today:** promise line + code/link copy + earnings bar + 好友狀態 + 命中換存卡 shelf.

### Why users under-invite

1. **Reward is late and abstract** — 命中卡 only after friend’s **¥33.5+** paid path; hard to pitch in one sentence.
2. **No early win** — friend「已註冊未儲值」gives inviter nothing visible.
3. **Inviter gets no Deep** — card value is time-boxed usage, not wallet credit; weaker “earn by sharing” feel.
4. **One-shot story** — no ladder / progress after the first successful friend.
5. **Copy stacks three bonuses** (card / +5 / +10) in one paragraph → cognitive load on the Invite tab.

---

## 2. Design constraints (locked prefs)

- **1 Deep = $0.1**; list Deep face when sizing rewards.
- Packs stay **CNY SKUs** above; do not invent new pack prices for invite.
- **Paid rails only** for meaningful invite rewards (welcome / `FEIYU6767` / redeem never count).
- **Anti-abuse:** keep captcha, Gmail/`+tag` normalize, IP register limits; grants stay **idempotent once-per-invitee** (and once-per-account where noted); **no clawback** default; no signup-only large Deep.
- Public / console copy: **書面語** (no Cantonese colloquial; no Admin jargon).
- `FEIYU6767`: keep as **ops/KOL signup credit** unless Kyle later merges it into user `aff` (out of scope for A/B/C pick).

---

## 3. Options for Kyle (pick one)

### A — 「首充即獎」Lower gate + Deep for inviter

**Thesis:** Make the pitch money-clear and reachable on the **30 Deep / ¥20** pack.

| Trigger | Inviter | Invitee |
|---------|---------|---------|
| First **paid cumulative ≥ 30 Deep** | **+10 Deep** once (`invite_paid30:<inviteeId>`) | **+5 Deep** once (move gate 50→30) |
| 命中換存卡 | **Off for new grants** (existing held/active cards keep working) | — |
| Organic ≥ 50 | Unchanged **+10 Deep** | Unchanged |

**Unit economics (face):** per successful invite ≈ **15 Deep** giveaway ($1.50 face) against invitee’s **≥ ¥20** paid. Card ops/rebate job no longer grows from new invites.

**Why it attracts:** 「邀請朋友儲值 30 Deep，你得 10 Deep、對方得 5 Deep」— one sentence, matches cheapest pack.

**Risk:** Lower gate → more farm attempts with real ¥20 packs; mitigate with daily cap on inviter grants (see §5).

---

### B — 「雙里程碑」Early Deep + keep 命中卡 *(recommended default)*

**Thesis:** Early cash-feel win at 30, premium card still at 50 — progress bar does the selling.

| Milestone | Trigger | Inviter | Invitee |
|-----------|---------|---------|---------|
| M1 | First paid cumulative **≥ 30 Deep** | **+5 Deep** once | **+3 Deep** once |
| M2 | First paid cumulative **≥ 50 Deep** | **命中換存卡** once (same as today) | **+5 Deep** once (same key as today; if M1 already paid +3, credit **+2 more** to total +5, or grant full +5 only at M2 — **prefer: +3 at M1, +2 at M2**) |
| Organic ≥ 50 | — | **+10 Deep** unchanged |

**Unit economics (face):** full path ≈ inviter **5 Deep + 1 card**, invitee **+5 Deep** (+ organic +10). Partial path (only 30 pack) ≈ **8 Deep** face total.

**Why it attracts:** Inviter sees Deep land after friend’s first small top-up; still has a reason to nudge friend to **50**. Console chips 「已註冊 → 已達 30 → 已達 50」turn sharing into a checklist.

**Risk:** Two milestones = slightly longer rules text; UX must show a **3-step strip**, not a dense paragraph.

---

### C — 「邀請階梯」Keep ≥50 gate + ladder for serial inviters

**Thesis:** Don’t cheapen the gate; reward people who bring **many** paying friends.

| Layer | Rule |
|-------|------|
| Per invitee | Paid cumulative **≥ 50** → inviter **+5 Deep + 命中換存卡**; invitee **+5** (same gate as today; **add** inviter Deep) |
| Ladder (lifetime *successful* invitees = paid ≥50) | **3** → bonus **+15 Deep** once · **5** → extra **命中卡 ×1** once · **10** → **+50 Deep** once |
| Organic ≥ 50 | **+10** unchanged |

**Unit economics (face):** base per invite ≈ **10 Deep + 1 card**; ladder adds rare lumps for power users (caps once each).

**Why it attracts:** Power users / KOLs farm *legitimate* share loops; console progress ring 「3 / 5 / 10 位好友已首充」is a status game.

**Risk:** Weak for users with only one friend; still feels “far” if the first friend never tops up 50. Pair with strong unpaid-nudge UX (§4) or this underperforms A/B for casual invite.

---

## 4. Console UX (all options; ship with chosen mechanics)

Keep one composition on Invite tab — share first, rules second, lists third.

### Layout

1. **Hero promise** — one headline + one short rule sentence (option-specific; see §6).
2. **Share block** — 邀請碼 + 邀請連結 + primary CTA「複製邀請文案」(copies ready message, not only URL).
3. **Progress**  
   - **A:** simple counter「成功邀請（已儲值 ≥30）」.  
   - **B:** 3-step strip per friend / aggregate: 已註冊 → 已儲值 30 → 已儲值 50.  
   - **C:** ring or meter toward ladder 3 / 5 / 10 + per-friend ≥50 check.
4. **好友狀態** — chips only: `已註冊` / `未儲值` / `已達門檻` (B: `已達 30` / `已達 50`). Masked identity as today.
5. **獎勵架** — 命中換存卡 shelf (hide or demote if A turns off new cards); Deep grants appear in Credits order history, with a one-line「本次邀請累計 Deep」on Invite.
6. **Nudge** — when ≥1 friend is `已註冊` and not yet paid: muted line + button「複製催儲值文案」(still 書面語, not spammy).

### Interaction notes

- Primary CTA = **copy share text** (code + link + one-line benefit); secondary = copy link only.
- Empty friends: one sentence CTA, no card grid clutter.
- Do **not** show Admin type ids (`cache_hit_free_3d`), freeze jargon, or USD.
- After pay settle that grants invite rewards: toast on inviter session if open is optional later; v1 = refresh Invite + Credits order line is enough.

---

## 5. Anti-abuse (apply to whichever option)

| Control | Detail |
|---------|--------|
| Paid-only gates | OPCPay + Stripe `settlePaid` cumulative only |
| Idempotency | Distinct `creditedKeys` / `invite-card:<id>` per grant; recover-safe |
| No signup Deep | Registration alone never pays inviter (progress chip only) |
| Existing signup defenses | Captcha, IP limits, Gmail/`+tag` normalize — unchanged |
| Inviter daily cap (new) | Recommend **≤ 5** successful paid-invite grants / UTC day (A/B especially); excess queue to next day or hard-stop with 書面語 error |
| Self-invite | Reject same canonical email / same New API user; keep no self-`aff` |
| `FEIYU6767` | Does **not** set `inviter_id`; no inviter reward path |
| Refunds | No auto-clawback (ops manual); same as today |
| Ladder (C only) | Count only invitees with paid ≥50 and inviter grant succeeded |

Residual: distinct real mailboxes + real paid packs can still earn — accepted cost; do not add KYC in this redesign.

---

## 6. 書面語 copy (zh) — pick with option

### A

- **標題:** 分享邀請碼，儲值即可獲獎  
- **規則:** 好友使用你的邀請碼註冊，並首次累計儲值滿 30 Deep：你獲得 10 Deep，對方獲得 5 Deep。試用與兌換碼不計入儲值。  
- **分享文案:** 我在用 CacheDeep（Deepseek Flash，約官方一半價）。用我的邀請碼 {code} 註冊，首次儲值滿 30 Deep 可獲 5 Deep：{link}  
- **催儲值:** 你已用我的邀請碼註冊 CacheDeep。首次儲值滿 30 Deep，雙方均可獲得獎勵。

### B *(recommended copy shape)*

- **標題:** 分享邀請碼，雙方分步獲獎  
- **規則:** 好友使用你的邀請碼註冊後：首次累計儲值滿 30 Deep，你獲 5 Deep、對方獲 3 Deep；滿 50 Deep，你再獲命中換存卡、對方再獲 2 Deep。試用與兌換碼不計入儲值。  
- **分享文案:** 邀請你使用 CacheDeep。用邀請碼 {code} 註冊，首次儲值滿 30 Deep 即有獎勵，滿 50 Deep 更多：{link}  
- **催儲值:** 你已完成註冊。首次儲值滿 30 Deep 即可解鎖雙方獎勵。

### C

- **標題:** 邀請好友首充，累積階梯獎勵  
- **規則:** 好友使用你的邀請碼註冊，並首次累計儲值滿 50 Deep：你獲得 5 Deep 與命中換存卡，對方獲得 5 Deep。成功邀請達 3／5／10 人另有階梯獎勵。試用與兌換碼不計入儲值。  
- **分享文案:** 我在用 CacheDeep。用邀請碼 {code} 註冊，首次累計儲值滿 50 Deep，你可獲 5 Deep：{link}  
- **催儲值:** 你已註冊。首次累計儲值滿 50 Deep，即可獲得 5 Deep，我亦會獲得邀請獎勵。

**EN:** mirror the same structure in `dictionaries.js` when implementing; keep formal tone.

**Credits order lines (examples):** `邀請獎勵 +10 Deep` / `邀請里程碑 30 +5 Deep` / `邀請階梯 3 人 +15 Deep`.

---

## 7. Sidecar / FE touchpoints (after pick — not now)

| Area | Likely change |
|------|----------------|
| `settlePaid` | New grant helpers + paid cumulative thresholds 30 and/or 50 |
| `invite-program.json` | Expose gates, Deep amounts, ladder, `cardsEnabled` for console |
| `GET /api/pay/invitees` | Per-friend milestone flags for chips |
| `GET /api/pay/invite-program` | Public numbers for copy |
| Console Invite panel | Promise, progress, copy-CTA, nudges (§4) |
| Credits history | New order method labels |

No VPS deploy / no FE ship until Kyle selects.

---

## 8. Decision — Kyle

Reply with **A**, **B**, or **C** (or e.g. 「B but inviter M1 = +8」).

| | A 首充即獎 | B 雙里程碑 | C 邀請階梯 |
|--|-----------|-----------|-----------|
| First paid gate | **30** | **30 then 50** | **50** |
| Inviter primary | **+10 Deep** | **+5 Deep → 命中卡** | **+5 Deep + 命中卡** + ladder |
| Best for | Casual one-friend share | Balanced growth | KOL / serial inviters |
| Card program | New grants **off** | **Keep** | **Keep** + extras |

**Open nits (only if needed after pick):**

1. B: confirm invitee split **+3 / +2** vs all **+5 at M2 only**.  
2. A/B: confirm inviter **daily cap = 5**.  
3. C: confirm ladder table **15 / extra card / 50** Deep.

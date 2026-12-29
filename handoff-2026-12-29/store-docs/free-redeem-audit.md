# Free redeem orders audit (API-162) + leak follow-up (API-165)

**Why this user has free Deep:** they stacked the welcome trial, three still-live API-108 smoke shared promos (each once), and one New API one-shot code Kyle created — not a same-code multi-redeem bug.

**Leak classification (API-165):** Kyle never distributed `FEIYU666` / `KYLE108` / `CD108LIVE` to customers — treat as **ops leak**. Codes left **active** by Kyle order; exposure hardened instead of revoke.

## Account

| Field | Value |
|-------|--------|
| New API user id | **77** (`cd_uid_77`) |
| Username | **xmidusa** |
| Registered | 2026-11-27 19:25:56 Asia/Taipei |
| Inviter | none (`inviter_id=0`) |
| Paid OPCPay/Stripe orders | none |

## Orders in Admin「此用戶訂單」

Times below are **Asia/Taipei (UTC+8)**.

| Order | Deep | Code | Source | Once-per-account |
|-------|------|------|--------|------------------|
| `ord_redeem_mwyxcb1i` | 10 | New API one-shot (hex; created by admin `kylelau339`) | New API `redemptions` id 7 → console fallback `POST /api/user/topup` | N/A (one-shot globally; used by uid 77) |
| `ord_redeem_mwyzeeo7` | 5 | `FEIYU666` | Shared promo (API-108 smoke; max 100) | Enforced — first redeem for this code on uid 77 |
| `ord_redeem_mwyzfi0c` | 5 | `KYLE108` | Shared promo (API-108 P0 test; max 100) | Enforced — first redeem for this code on uid 77 |
| `ord_redeem_mwyzfqy4` | 5 | `CD108LIVE` | Shared promo (API-108 P0 live; max 50) | Enforced — first redeem for this code on uid 77 |

Also (not in the four-row table, but on the same wallet): **welcome 1.5 Deep** at signup (`welcome:77`). Not FEIYU6767 (that would have been 5 Deep welcome). No `first_topup_bonus` / `invitee_first_topup` (no paid cumulative ≥50).

**Total free granted:** 1.5 + 10 + 5 + 5 + 5 = **26.5 Deep**.

## Verdict (API-162)

**Legit under current rules — not a multi-redeem hole.**

- Shared promo idempotency is **once per account per code** (`promo:<CODE>:<userId>`). This account redeemed each of three *different* codes once; re-redeeming the same code would return `already_redeemed`.
- The $0 / `rail=redeem` rows are expected for promo and New API topup codes (gross is always 0).

## Leak vector (API-165)

| Surface | Finding |
|---------|---------|
| Live Admin HTML `/admin/` | **Confirmed.** Unauthenticated page HTML included create-form placeholder `feiyu666` (= active smoke code). Admin gate is client JS only. |
| Live console redeem placeholder | Fake examples `LAUNCH1 / CACHEDEEP5 / WELCOME` (not the smoke trio; scrubbed). |
| `GET /api/pay/admin/promos` | **Not** the list leak — unauth returns 401 `missing_session`. |
| `cachedeep.com/docs/*` / `internal/*` / store media URLs | SPA fallback homepage HTML — **not** raw ship notes/screenshots. |
| GitHub | No public hits for the three smoke strings. |
| Redeem timing (uid 77) | All three within ~1 minute → list in hand. `FEIYU666` from Admin placeholder is enough for that one code; `KYLE108` / `CD108LIVE` fit ops screenshot / ship note / Admin UI share. |

Redeemer counts at audit (distinct accounts): `FEIYU666` 8 · `KYLE108` 3 · `CD108LIVE` 2 (includes test/admin accounts).

## API-165 actions

1. **No revoke** (Kyle) — smoke codes remain active.
2. **Scrubbed** live + store placeholders (`YOURCODE` / `輸入兌換碼`).
3. **Sidecar harden:** sync idempotency claim before New API credit; strip used/max/ledger from public redeem failures; trim success `promo` payload.
4. Backup on VPS: `/opt/cachedeep/backups/api165-20261127-131346/`.

See [anti-abuse-redeem.md](./anti-abuse-redeem.md).

## Options for Kyle (still open)

1. **Revoke** smoke promos when ready — blocks new redeems; no clawback.
2. Keep product stacking rules; treat leftover test codes as ops hygiene.
3. Product tighten: lifetime shared-promo cap or max free Deep from promos.
4. Optional clawback for uid 77 (New API quota) — separate from revoke.

See also: [shared-promo-redeem-plan.md](./shared-promo-redeem-plan.md), `internal/api162-free-redeem-audit.md`, `internal/api165-anti-abuse-redeem.md`.

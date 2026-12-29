# Admin flash vs eco route mix

## Verdict

**Worth doing — Admin-only.** Eco and flash share the same token list prices, but the prepaid packs differ: same **$14/mo** reset, flash **$160** credit vs eco **$290** credit, plus **one shared $20 extra** across both (not $20 each). More safe eco share stretches supplier credit and margin. Customers keep one public model (`deepseek-v4.1-flash`); never surface eco in console/docs.

## Locked supplier economics (ops)

| Model (internal) | Input /1M | Output /1M | Cache read /1M | Pack |
| --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash` | $0.3 | $1.2 | $0.006 | $14/mo → $160 credit |
| `deepseek-v4.1-flash-eco` | $0.3 | $1.2 | $0.006 | $14/mo → $290 credit |
| Shared extra | — | — | — | **+$20 total** (one pool, not per model) |

Unit prices match; pack depth does not. Dashboard goal: **% requests / % tokens on eco vs flash**, plus **estimated $ burn** against each pack’s credit and the shared $20 extra.

## Forgone revenue: 命中免計 / 命中換全

Also on Admin Ops: when cache-hit input is not charged (launch **命中完全不計費** CacheRatio=0, and/or invite **命中換存卡** rebate window), show **how much revenue we forwent**.

- **Method:** For each consume/log row (or rebate ledger) with cache-hit tokens under a free-hit entitlement: `forgone ≈ hit_tokens/1e6 × sell_cache_hit_rate` (use live sell rate card; if CacheRatio=0 on New API, reconstruct what we *would* have charged at normal `cache_ratio`).
- **Split dimensions:** by promo kind (`global_cache_ratio_0` vs `free_card_rebate`), range 24h/7d/30d, optional per-user rollup later.
- **UI:** same Ops panel — one metric/table「命中免計少收」with Deep + USD ledger equivalent; formal zh; never show on customer console.
- Reuse sidecar free-card rebate job + New API logs; do not invent a second billing system.

## Data flow

```mermaid
flowchart LR
  Client[Client_public_flash]
  Proxy[routing_proxy]
  NA[New_API_logs]
  Side[opcpay_sidecar]
  Admin[Admin_Ops_panel]
  Client --> Proxy
  Proxy -->|"rewrite eco or flash"| NA
  Proxy -->|counters_reasons| Side
  NA -->|consume_by_model| Side
  Side --> Admin
```

1. **Tokens / $ burn:** New API consume logs already store the **rewritten** model id → aggregate flash vs eco without new billing plumbing.
2. **Route quality:** [`internal/routing-proxy/`](../internal/routing-proxy/) today only sets `x-cd-route-pool` / reason headers and does not persist mix → add process counters (requests by pool + reason) + optional append-only JSONL under `/opt/cachedeep/data/route-mix/`.
3. **Admin API:** sidecar `GET /api/admin/route-mix?range=24h|7d|30d` (admin-gate) returns percentages, token totals, estimated burn, pack remaining estimate, top reasons.
4. **UI:** Admin Ops panel one table (not a second customer surface): columns Model · Request % · Token % · Est. burn $ · Pack credit · Est. remaining.

## Out of scope

- Public / console exposure of eco
- Auto-tuning `T_simple` from this table in v1 (show mix first; tune later)
- Splitting upstream URLs/keys (still one channel until you split)

## Ship checklist

- Persist proxy counters + sidecar aggregate from New API logs
- Wire Ops table: route mix + **命中免計少收**; formal zh labels (內部路由 / 不對客)
- Smoke: force simple vs vision traffic, confirm % moves; confirm forgone Deep moves under free-hit; screenshot under `media/frontend/`

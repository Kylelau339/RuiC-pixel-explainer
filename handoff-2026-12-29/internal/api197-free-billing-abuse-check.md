---
cursor:
  subagentId: "bc-235df38f-12a6-5f79-886b-d9d548f40ad2"
---

# API-197 — Free-billing / stolen-account abuse check (internal)

User doc: [`docs/free-billing-abuse-check.md`](../docs/free-billing-abuse-check.md)

- VPS: `root@83.229.125.201` via store SSH `internal/ssh/cachedeep-vps`
- Audit window: 48h + 7d as of **2026-11-28 11:58 Asia/Hong_Kong**
- **Verdict:** No stolen-account → free-billing bypass. Known vectors only (global cache-hit promo ON; smoke shared promos; contained euploading farm).
- **Follow-up (Kyle 粵「前排免費三日」):** Live check 2026-11-28 12:10 HKT — `promo.freeApi.active=false`, GroupRatio restored (no group=0), cannot re-enter without ops `force_active`. Only T+6s lag row with `group_ratio=0`. Noted in `docs/free-billing-abuse-check.md` + `docs/free-api-rpm-promo.md`.
- Task **API-197** complete → coordinator should mark **for-review** / done after Kyle reads doc.

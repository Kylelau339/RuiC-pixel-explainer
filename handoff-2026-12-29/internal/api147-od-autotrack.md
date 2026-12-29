---
cursor:
  subagentId: "bc-23af1ec0-ec0b-5811-b7ed-319eb0bd92dc"
---

# API-147 — OpenDesign Admin auto-track?

**Verdict: partial.** No public OD quota API → true hands-off sync is not “turn a switch.” Auto-refresh is feasible only with an authenticated secret on the VPS (Control Key preferred over session cookie). Stay manual is still the locked default until Kyle opts in.

## Why Admin shows expired while OD shows ~6d left

Live `/opt/cachedeep/config/providers.json` (read 2026-11-23T12:47Z):

| Field | Live Admin store | Live OD UI (Kyle) |
|-------|------------------|-------------------|
| `codingRemainPct` | **72** | **72%** |
| `resetCards` | **1** | **1** |
| `paygUsd` | 20.10 | ~$20 |
| `windowResetsAt` | **2026-11-22T14:25:00.000Z** (past) | countdown **~6d 1h…** |
| `updatedAt` | 2026-11-23T12:43:42Z | — |

Admin warning `7 日視窗已到期（待手動更新快照）` is correct: `accountWarnings()` compares `windowResetsAt` to `Date.now()` and emits `window_overdue` when ≤ 0 (`internal/opcpay-sidecar/lib/providers.js`). Someone (or a partial paste) refreshed **% / cards** today but left the **absolute window timestamp** on the previous cycle (seeded 2026-11-17 from “~5d5h30m → 2026-11-22T14:25Z”). OD rolled into a new 7-day window; Admin did not advance `windowResetsAt`.

Store mirror `internal/config/providers.json` may lag; **VPS file is source of truth**.

## How Admin stores OD snapshots today

| Item | Detail |
|------|--------|
| File | `/opt/cachedeep/config/providers.json` (`CD_PROVIDERS_PATH`) |
| API | `GET`/`PUT /api/providers` (site-admin token **or** New API admin/root session) |
| Fields | `label`, `plan`, `monthlyUsdCost`, `periodEndsAt`, `codingRemainPct`, `windowResetsAt`, `paygUsd`, `resetCards`, `notes`, `updatedAt` |
| Edit flow | Admin `/admin/#providers` form → PUT upsert by `id` |
| Expiry UX | Server computes warnings; UI shows countdown / 「已到期」; meta line says「僅手動快照」 |
| Design lock | Prefs + `docs/admin-providers.md` + API-89: **manual only; no public quota API; no scrape invent** |

No cron, no OD credential file, no auto-roll of `windowResetsAt` when the date passes.

## Is there a public OD quota API?

**No official public unauthenticated quota API.** OpenDesign Help Cloud API covers **inference / media keys**, not account Coding Plan dashboards. Inference API keys **cannot** read quota (community tooling agrees).

**Authenticated, undocumented-but-real GETs** (used by third-party meters; may change without notice):

| Auth | Endpoint (host `amr-api.open-design.ai`) | Notes |
|------|------------------------------------------|-------|
| Control Key Bearer + workspace header | `…/workspaces/{id}/billing/preflight` | Prefer for server cron; not the inference key |
| Session Cookie | `…/billing/coding-plan-usage` (+ optional `…/workspaces/current`) | Expires when browser session dies |
| Same credential | `…/wallet/balance` | PAYG-ish wallet; independent of windows |

Official Help does **not** document these as a supported ops integration for CacheDeep. Treat as **fragile / ToS-grey / break-on-OD-update**. Do not invent additional endpoints.

## Auto-track options (risk)

| Option | Feasible? | Risk / cost | Fit |
|--------|-----------|-------------|-----|
| **A. Stay manual** (current) | Yes | Drift when paste incomplete (today’s bug) | Default lock |
| **B. Paste UX** — relative「剩餘 Xd Yh」→ set `windowResetsAt`; block save if window past while % updated | Yes, small FE/sidecar | None security | **Best immediate product fix** |
| **C. Stale notify only** — cron/email when `window_overdue` or `updatedAt` age > N | Yes (Resend already on VPS) | Low; still manual numbers | Good safety net |
| **D. VPS Control Key + cron → PUT providers** | Partial auto | Secret on disk only; OD may change shape; need workspace id; inference key wrong | **Best real auto-track if Kyle opts in** |
| **E. Session cookie scrape / cron** | Partial | Cookie rotates often; ToS/session theft surface | Worse than D |
| **F. Email parse OD receipts** | Unknown | OD may not email window %; brittle | Skip unless Kyle confirms mail exists |
| **G. Auto +7d when overdue without new %** | Dangerous | Clears「到期」while %/PAYG stay stale → false green | **Do not** |
| **H. Invent public API / password in chat** | No | Forbidden by task + prefs | Out |

## Recommended path

1. **Now (ops, no code):** In Admin edit OpenDesign Go Plus #1 — set `windowResetsAt` from OD countdown (~now + 6d1h; prefer exact OD reset timestamp). Keep 72% / PAYG / resetCards=1. Refresh; warning should clear.
2. **v1 product (safe, no OD secret):** Paste helper for relative countdown + hard warn if saving overdue `windowResetsAt` with a fresh `updatedAt`. Optional Resend ping on `window_overdue`.
3. **v1.5 auto (only if Kyle wants):** Place **Control Key + workspace id** in `/opt/cachedeep/secrets/` (chmod 600; never chat/store). Hourly cron GET `billing/preflight` (+ wallet) → map 7-day window (`durationSeconds` 604800) remain % + `resetsAt` + balance → write `providers.json`. Document that inference keys fail; cookie mode is fallback only.

**This pass:** diagnose + propose only — no code/deploy (needs Kyle choice on secret-based cron vs paste UX).

## Evidence

- Live JSON via SSH `root@83.229.125.201` (key via `/tmp` copy; store key mode too open for ssh).
- Code: `lib/providers.js` `accountWarnings` / `manual_only: true`; Admin form in `volt/admin.js`.
- Docs: `docs/admin-providers.md`, prefs upstream credit line, API-89 ship notes.
- External: OD Help Cloud API (no quota); dsh-cost-meter `opendesign-billing.md` documents Control Key / Cookie GETs (third-party; not CacheDeep invent).

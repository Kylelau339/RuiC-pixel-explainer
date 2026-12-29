---
cursor:
  subagentId: "bc-9ccd5e4f-76d5-5aa1-a4ba-0d63a0fdf0d1"
---

# CacheDeep 通行證 integration

Updated 28 Dec 2026 (Hong Kong). #47 (`433fd31`) is merged onto #52 at `7af2b07` in PR https://github.com/Kylelau339/RuiC-pixel-explainer/pull/53, branch `cursor/pass-wallet-stack-merge-f0d1`, head `ceb37b2`, stacked on #52. Not merged to main, not deployed.

## Rules

- Each purchase issues one unused card. Activation consumes that plan's count (A 1, B 2) and starts the window. Overlapping cards and admin grants queue. Unused cards are refundable; activated ones are not.
- Card names and prices come from live OPCPay: "A 性价比 - 日卡" (`day_std`, `S0806000221850007`) and "B 开发者高速 - 日卡" (`day_fast`, `S0806000221850008`).
- The pass project uses only `opcpay_pass_api_key`. Payment is confirmed by `transactionQuery`.

## Audit items

P1 to P8 and the #47 should-fix list in `prelaunch-audit.md` are covered in code. Also fixed: a request sent while the previous consume log was still being written got a 503. The hand merge is done in #53. Added there: card wallet, card refunds, plan mapping and the tier budget in the new admin console; pass order refunds void only that order's unused card; pass admin routes need the console token; refund debits wait for an open pass hold; the sidecar also requires `CD_PASS_ENABLED`; Kimi usage costs 0.42.

## Tiers and budget

Read-only live check on 2026-12-28 at 22:48 HKT. Channels 1 and 2 are Go Plus (concurrency cap 20, multi-day resets). Channels 4, 5 and 6 are Go: cap 10 (channel 5 refused at `Plan concurrency limit exceeded (10)`, each peaked at exactly 10 concurrent successes) and 402s on 2026-12-03 that reset within 5 hours. Their "Go Plus" names are wrong. The 7-day budget is 2 × 20 + 3 × 15 = 85 credits. The 5-hour window limits passes only when every counted account is Go, or when an admin sets a 5-hour total; while a Go Plus account is active it only displays Go usage.

## Needed on the server

- `CD_PASS_ENABLED=1` on the routing proxy and the sidecar. Passes are off without it on both.
- `CD_PASS_SIDECAR_URL` on the proxy and `CD_ROUTING_PROXY_URL` on the sidecar, pointing at each other across containers.
- The same `CD_PASS_INTERNAL_SECRET` on both. Once set it is required even from loopback.
- `CD_PAY_DATA_DIR` readable by the proxy, for billing modes and the active-pass snapshot.
- `opcpay_pass_api_key` and `CD_NEWAPI_ADMIN_TOKEN` on the sidecar.
- Optional `CD_PASS_TOKEN_DB_PATH` on the proxy: a writable New API database path, for keys with a quota limit.

Full list: `docs/opcpay-integration.md` in the PR.

## Behavior to know

- If the sidecar is down, `pass_only` keys and users with an active pass wait up to 5 seconds for it, then get 503. PAYG would charge Deep for usage the pass covers. Everyone else continues as PAYG. A normal restart is a short delay.
- Requests always use the client's own key. Without `CD_PASS_TOKEN_DB_PATH`, pass usage counts toward a limited key's own limit.
- The shared pool budget is the sum of each active channel's tier credits (see Tiers and budget). If the channel snapshot is missing or over 24 hours old, every configured channel counts. Admin can set a total.
- The earlier default of 74 per account was Eco face value, while usage is measured in credits, so the budget was about 3.7 times too large.
- The pool scan survives a sidecar restart.

## Verification

- On #53: proxy 33 tests plus the pass suites, sidecar suites plus 22 `node --test` tests, admin console 90 tests, ops 7 tests, all passing.
- The console and admin flows pass in a browser with a mocked OPCPay client.
- Not tested: a live Alipay purchase and live `/v1` traffic with a pass.
- The repository has no GitHub Actions workflows. Its PR checks are the Cursor review agents.

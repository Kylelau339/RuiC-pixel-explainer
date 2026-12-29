---
cursor:
  subagentId: "bc-1032b046-6e9c-5f78-b370-88365d615929"
---

# routing-proxy: stop `[cd-debug]` leak (PR #45) — Live deploy (2026-12-17 ~01:00 Asia/Taipei)

PR #45 merged as main `cd7b2fc` (feature commit `86c434a`). PR files: `internal/routing-proxy/{README.md, lib/debug-prefix.js, package.json, server.js, test/no-debug-leak.test.mjs}`.

## Diff-first findings
- Live `lib/debug-prefix.js` and `package.json` == pre-PR main (`e5f0c1a`) → safe to take main bytes.
- Live `server.js` **differs** from pre-PR main: Live lacks the earlier-main `enforcePublicModelBody` (public-model scrub: rewrites any non-public model to `deepseek-v4.1-flash` on all /v1 text paths). Not part of PR #45, so **not deployed** (would be a behaviour change; flag to Kyle if he wants it).
- Therefore `server.js` = Live + **only PR #45 hunks** (`git diff e5f0c1a cd7b2fc`): 5 of 6 hunks applied (header: `x-cd-msg-id`/`x-cd-msg-ts` on upstream request; no prefix injected; smoke self-test update); the 6th is a comment-only hunk (context differs) — skipped. Remaining diff Live-vs-main is only `enforcePublicModelBody` + that comment.
- Local `node server.js --smoke` on staged files: `api232_ok: true`, `api228_ok: true`.

## Deployed
- Files: `/opt/cachedeep/routing-proxy/{server.js, lib/debug-prefix.js, package.json}` (README/test not shipped).
- Backup: `/opt/cachedeep/backups/api259-20261216T165828Z/` (server.js, lib/debug-prefix.js, package.json).
- Marker: `/opt/cachedeep/config/API259-ROUTING-DEBUG-LEAK-CD7B2FC.txt`.
- `docker compose up -d --build` in routing-proxy dir only; `cachedeep-routing` healthy. opcpay, new-api, caddy untouched (uptimes unchanged).
- (First attempt aborted on a local shell quoting error before installing anything; nothing partially applied.)

## Proof
- Public `POST /api/ext/trial/chat` (fresh device, stream:true, translate prompt "Translate to English: 今天天氣很好…"): 200, 33 chunks + `[DONE]`, answer "The weather is nice today; let's go for a walk in the park.", **0** occurrences of `cd-debug`/`cdmsg_` in the stream.
- Live routing log events now `cd_msg_debug … "applied":false` (ids allocated, nothing injected).
- Upstream header: local mock-upstream run of the staged proxy received `x-cd-msg-id: cdmsg_…` and `x-cd-msg-ts`, request body contained no `[cd-debug]`. (Real New API request headers not capturable without tcpdump; logs confirm id allocation.)
- Normal `/v1` on Live (`api.cachedeep.com`, sidecar trial key from env, not printed): non-stream 200 "pong", model `deepseek-v4.1-flash`, no `[cd-debug]`; stream with legacy `[cd-debug]` echoed in an assistant history turn: 200, 25 chunks + `[DONE]`, 0 leaks.

## Rollback
Copy files from the backup dir back and `cd /opt/cachedeep/routing-proxy && docker compose up -d --build`.

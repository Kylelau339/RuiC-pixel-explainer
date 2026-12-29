---
cursor:
  subagentId: "bc-e07051ce-73eb-5006-bb81-d4166f309e51"
---

# Transcript extract: pay session mint + SVG→400 proof

Source: `/tmp/cursor/cloud-agent-transcripts/2026-11-28T13-49-26Z-0f47/bc-cf07e8d9-2680-50cb-bf5b-1c68d4d9a6ad/transcript.json`

Patterns `smoke-pay`, `cd-console-session`, `session-minted`, `New-Api-User`, `Bearer` **did not** appear in the successful mint/proof path. Session was minted in-process via `mintSession`, not via HTTP `/api/pay/session` with New API headers.

## 1. Exact commands

### Unit smoke (local store, before live HTTP)

```bash
node --input-type=module -e '
import { requireSafeToken, isSafeToken } from "./lib/order-id-validate.js";
const bad = requireSafeToken("<svg onload=1>", "code");
const good = requireSafeToken("FEIYU666", "code");
...'
```

Result: `code_invalid` / good=`FEIYU666` / `idempotency_key_invalid`.

### Live proof script (written then run via docker network namespace)

`/tmp/api216-xss-prove.mjs` core:

```js
const token = mintSession({ userId: "cd_uid_xssproof", username: "xssproof" });
const cookie = `cd_pay_session=${encodeURIComponent(token)}`;
// POST http://127.0.0.1:8790/api/pay/{redeem-record,redeem,purchase,stripe/checkout}
// with Cookie + XSS payloads
```

Deploy/run:

```bash
scp ... /tmp/api216-xss-prove.mjs root@83.229.125.201:/tmp/api216-xss-prove.mjs
ssh ... root@83.229.125.201 '
docker run --rm --network container:cachedeep-opcpay \
  --env-file /opt/cachedeep/secrets/opcpay-session.env \
  -v /opt/cachedeep/opcpay-sidecar/lib:/app/lib:ro \
  -v /tmp/api216-xss-prove.mjs:/app/api216-xss-prove.mjs:ro \
  -w /app node:20-alpine node api216-xss-prove.mjs
'
```

### Proven HTTP statuses (with minted cookie)

| Endpoint | Payload | Status / error |
|---|---|---|
| `/api/pay/redeem-record` | `<svg onload=...>` code | **400** `code_required` (message: charset) |
| `/api/pay/redeem` | `<img ...>` code | **400** `invalid_code` |
| `/api/pay/purchase` | Idempotency-Key `<svg>` | **400** `idempotency_key_invalid` |
| `/api/pay/stripe/checkout` | Idempotency-Key `<svg>` | **400** `idempotency_key_invalid` |

Unauthed host curl (no cookie) → **401** `login_required` on redeem-record/redeem/purchase (does **not** reach charset gate).

## 2. Credential source (redacted)

- Session HMAC: **`/opt/cachedeep/secrets/opcpay-session.env`** → env **`CD_PAY_SESSION_SECRET`**
- Passed into one-off mint container via `--env-file /opt/cachedeep/secrets/opcpay-session.env`
- Cookie name: **`cd_pay_session`**
- SSH key used for VPS: store path `internal/ssh/cachedeep-vps` → `/tmp/cd-ssh/cachedeep-vps`
- Compose also lists sibling secret files (`opcpay.env`, `site-admin.env`, `newapi-admin.env`, …) — **not** used for this mint

## 3. Auth vs `requireSafeToken` order

Transcript states explicitly: without a pay session, HTTP fails at **`login_required` before code validation**. So **session auth (`requireSession`) runs before `requireSafeToken`**. The SVG→400 proof only appears after minting `cd_pay_session` and attaching the Cookie.

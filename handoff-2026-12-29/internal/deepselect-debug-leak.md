---
cursor:
  subagentId: "bc-4ad66a2d-6db5-5a90-b199-6bf744d96cf9"
---

# DeepSelect `[cd-debug]` leak

## Root cause
`internal/routing-proxy` (API-232, commit b8a01d2) prepended `[cd-debug] ts=<UTC> msg=cdmsg_<hex>\n\n` to the **last user message** of every `/v1/chat/completions` request (`applyPayloadLastUserDebugPrefix` in `lib/debug-prefix.js`, called from `handleChat` in `server.js`, plus the heavy-relay path). Both DeepSelect backends call that proxy (`CD_ROUTING_PROXY_URL`): trial `/api/ext/trial/chat` (`opcpay-sidecar/lib/ext-trial.js` `upstreamChatUrl`) and bound `/api/ext/chat` (`ext-bind.js`). For translate/explain prompts the model echoes the leading user text, so the header appears at the top of the result. It was not a first stream chunk and not system prompt text.

Extension repo `Kylelau339/deepselect-by-cachedeep` (cloned, DeepSelect/ 0.7.1): no `cd-debug`/`cdmsg` strings anywhere -> no extension change/PR. Sidecar (`opcpay-sidecar`) has none either. Screenshot file was not present in the store; description was enough.

## Fix (PR #45, https://github.com/Kylelau339/RuiC-pixel-explainer/pull/45, branch cursor/fix-cd-debug-leak-6cf9)
- Never write text into `messages[]`. ts/msg ids still logged (`cd_msg_debug`, route-mix) and sent upstream as `x-cd-msg-ts` / `x-cd-msg-id` headers.
- Strip legacy `[cd-debug]` headers from all messages (clients/extension history that already contain leaked text).
- Test `internal/routing-proxy/test/no-debug-leak.test.mjs` (`npm test` in routing-proxy): real proxy + echoing fake upstream; asserts no marker in upstream request, SSE stream, non-stream body, and legacy history stripped. 5/5 fail on old code, pass on new. `node server.js --smoke` updated and passing.

## Deploy
Live must redeploy only the **routing-proxy** container: `internal/routing-proxy/lib/debug-prefix.js`, `internal/routing-proxy/server.js` (also README/package.json/test, not runtime-critical). No sidecar or extension release needed. Users' past conversations with leaked text are cleaned by the history strip.

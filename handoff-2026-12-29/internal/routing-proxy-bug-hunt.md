---
cursor:
  subagentId: "bc-2f563857-70ff-5885-96fd-6b99761756b9"
---

# Routing proxy bug hunt

Read-only review of `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js` and `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/lib/`, including the uncommitted diff. Findings marked (repro) were reproduced against a local proxy with a mock upstream.

## Uncommitted changes

1. **Kimi output cap skipped when only `max_output_tokens` is sent** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/lib/kimi.js:10` and `:55-68`. A chat request with only `max_output_tokens` counts as limited, so no `max_tokens` is added. New API's chat DTO has no `max_output_tokens` field and drops it, leaving the request uncapped. Fix: on chat, move a lone `max_output_tokens` into `max_tokens` and delete it.

2. **Gemini paths reject model ids containing `/`** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:556`. `/v1beta/models/org/model:generateContent` now returns 404, although published model ids may contain `/` and New API accepts that path. Fix: use `/^\/v1beta\/models\/[^:]+(?::|%3[aA])(?:generateContent|streamGenerateContent)$/`.

## Pre-existing issues

3. **Published-model caps count fields the endpoint ignores** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:501-503` and `:537`. A chat request with only `max_output_tokens`, or a `/v1/responses` request with only `max_tokens`, gets no usable cap. Fix: check only the fields that endpoint reads (`max_output_tokens` for responses, `max_tokens` for messages and completions, `max_tokens` and `max_completion_tokens` for chat) and set `field` when none is present.

4. **New API `@key:value` model modifiers bypass the model checks on non-chat paths** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:428-434`, `:739-742`, `:2797-2800`. `kimi-k3.2-flash@thinking:off` on `/v1/messages` is forwarded, and New API routes it to `kimi-k3.2-flash`. The same suffix gets past the eco, hidden-model, and group checks and the per-model cap. Fix: run those checks on the base id before the trailing `@key:value` chain.

5. **Nested `model` keys cause false "Unknown model" rejections** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/lib/runtime.js:116-122`, called from `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:2795`. A tool schema or metadata value named `model` that matches a hidden or group-restricted id rejects the whole request. The body is now reserialized, so only the top-level field matters. Fix: check only `payload.model` and the URL model.

6. **Anthropic-format `/v1/models` keeps stale `first_id` and `last_id`** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:781-785`. After filtering and sorting, those fields can name a hidden model or disagree with `data`. Fix: set them from the filtered list.

7. **A client that disconnects before upstream headers arrive does not cancel the stream** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:2052-2053`. The `close` listeners are attached after `fetchUpstreamWithRetry`, so an earlier disconnect is missed and the upstream stream runs to completion after the inflight slot is released. Fix: call `markClientGone()` when `res.destroyed` is already true, and cancel the upstream body.

8. **Mid-stream resume can emit a corrupted SSE line** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:2418-2429`. A partial line left in the scrubber and decoder is joined to the first line of the replacement stream. Fix: reset the scrubber and decoder before reading the replacement stream.

9. **Soft-error details leak internal DeepSeek ids** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:1389`. Only Kimi and mapped ids are scrubbed, so a 5xx detail can expose `deepseek-v4.1-flash-eco` or `deepseek-v4.1-flash-1214`. Fix: scrub `rawDetail` with `scrubEcoModelText`.

10. **The vision check matches "vision" inside other words** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/lib/score.js:26`. Text such as "revision" or "provision" anywhere in the conversation forces the vision pool. Fix: use `\bvision\b`.

11. **The free-API usage ledger drops unflushed updates** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/lib/free-api-usage.js:24-34`. While `_mem.dirty` is set, the next read reloads the file and discards pending tokens. Fix: return `_mem.data` while dirty. Separately, `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:1717` resolves identity from the raw `Authorization` header, so a key with a `-channel` suffix is not matched to its user. Fix: pass `clientAuth(req)`.

12. **`/v1/responses` ids are rewritten** (repro). `/agent/repos/RuiC-pixel-explainer/internal/routing-proxy/server.js:1014-1017`. A `resp_…` id becomes `chatcmpl-cd-…`, so a follow-up using `previous_response_id` cannot find it. Fix: keep `resp_` ids on `/v1/responses`.

## Checked and found sound

- `requestTokenKey` matches New API's `TokenAuth` for `Authorization` Bearer, `x-api-key`, `x-goog-api-key`, `?key=`, the `sk-` prefix, and the channel suffix after `-`.
- The per-IP limiter released its slot after aborts, timeouts, pipelined requests, HTTP/1.0, and half-closed connections.
- Body reading handled oversized, chunked, empty, slow, and `Expect: 100-continue` requests, and idle keep-alive connections outlived `headersTimeout`.

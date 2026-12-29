---
cursor:
  subagentId: "bc-57f94583-475b-58a4-8061-19543b2bd761"
---

# API-114 — `/v1/models` metadata probe (no ship)

**Verdict: today NO** — clients that call「获取可用模型」/`GET /v1/models` **cannot** auto-fill context window (1M), max output (256K), or reasoning levels (off/low/medium/high). Live payload has none of those fields.

Probed: 2026-11-19 ~11:21–11:25 UTC · `https://api.cachedeep.com` · auth via VPS SQLite token (not stored here).

## Live `GET /v1/models` (public edge)

Auth required (no token → 401). With user `sk-…`:

```json
{
  "data": [
    {
      "id": "deepseek-v4.1-flash",
      "object": "model",
      "created": 1626777600,
      "owned_by": "advanced_custom",
      "supported_endpoint_types": ["openai"]
    }
  ],
  "object": "list",
  "success": true
}
```

**Present fields only:** `id`, `object`, `created`, `owned_by`, `supported_endpoint_types`.

**Absent (Kyle’s WorkBuddy manual fields):** `context_length` / context window, `max_tokens` / max output, `reasoning` / thinking levels, `capabilities`, pricing, modality flags beyond endpoint type.

Same object shape via routing-proxy `:8788`. Direct New API `:3001` also returns **eco** (`deepseek-v4.1-flash-eco`) with identical sparse fields; public path strips eco (documented MVP).

`GET /v1/models/deepseek-v4.1-flash` → `model_not_found` (no retrieve-by-id enrichment).

## Related New API endpoints

| Endpoint | Result | Context / reasoning? |
|----------|--------|----------------------|
| `GET /api/pricing` (auth or noauth 200) | Billing ratios only (`model_ratio`, `completion_ratio`, `cache_ratio`, groups, vendor) | **No** |
| `GET /api/status` | Site/feature flags | **No** |
| `GET /api/models` (user sk) | 401 | N/A |
| SQLite `models` table | Empty; schema has name/tags/vendor/endpoints — **no** context/reasoning columns | **No** |
| Channel row | `deepseek-v4.1-flash,deepseek-v4.1-flash-eco` | IDs only |

Routing-proxy (`internal/routing-proxy/server.js`) only **filters** `*-eco` from `/v1/models`; it does **not** inject metadata.

## Store docs / routing

- `docs/routing-sidecar-plan.md`, `docs/roadmap.md`, `internal/routing-proxy/README.md`: public flash only; `/v1/models` hides eco. **No** model metadata exposure contract.
- `docs/dsh-quickstart.md` / WorkBuddy: manual `~/.codebuddy/models.json` (id, apiKey, url, tool/vision). Screenshot `media/docs/workbuddy-models.png` does not document API auto-detect of context/reasoning.
- `docs/backend-api-contract.md`: pricing groups; not OpenAI models schema extensions.

## Auto-fill answer

| Client need | Today from our API? |
|-------------|---------------------|
| Context window 1M | **No** |
| Max output 256K | **No** |
| Reasoning map off/low/medium/high | **No** |

Stock OpenAI `Model` objects also omit context/reasoning; gateways that auto-fill (OpenRouter-style, etc.) add **non-standard** fields. WorkBuddy「获取可用模型」will only pick this up if it reads those extensions (or a custom endpoint) — we expose neither today.

## If we want clients to auto-detect (our side)

1. **Enrich `GET /v1/models`** (prefer routing-proxy rewrite so New API stays vanilla), e.g.:
   - `context_length` / `max_model_len`: `1000000`
   - `max_tokens` or `max_completion_tokens` / `max_output_tokens`: `256000`
   - Reasoning: either nested `reasoning: { levels: ["off","low","medium","high"] }` / `supported_reasoning_efforts`, or a `capabilities` object — **must match whatever WorkBuddy already parses** (confirm client schema before locking names).
2. Optionally mirror the same on a CacheDeep custom path if the client only understands a vendor-specific「获取可用模型」shape (not pure OpenAI).
3. Document the contract in `docs/` + quickstart so manual `models.json` becomes fallback only.
4. Do **not** invent OpenAI-official fields that aren’t in the OpenAI schema; treat this as an explicit gateway extension.

**Not done:** deploy, proxy change, client reverse-engineering beyond live API + store docs.

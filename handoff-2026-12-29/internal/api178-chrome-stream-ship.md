---
cursor:
  subagentId: "bc-f7b58143-f6bf-525b-9582-41ee133615c8"
---

# Ship: API-178 — Chrome stream reliability

Updated: 2026-11-27 22:17 Asia/Taipei · **COMPLETE** (extension store **v0.6.3** includes API-178)

## Goal

DeepSelect MV3 background fetch/SSE: fewer hard disconnects on gateway flaps; **one** client retry on 502/503/504; CacheDeep-friendly errors (align API-174 soft 503); **never** show eco model id.

## Align API-174

Gateway soft body (live / store routing-proxy):

```json
{
  "error": {
    "message": "CacheDeep is temporarily unable to complete this request. Please retry shortly.",
    "type": "api_error",
    "code": "service_unavailable",
    "retryable": true
  }
}
```

Extension maps that (+ raw 502/503/504 + HTML Bad Gateway) → UI:

`CacheDeep 暂时无法完成请求，请稍后再试。`

Ship ref: `internal/api174-503-soft-fallback-ship.md`

## Changes

| File | Detail |
|------|--------|
| `internal/chrome-selection-ai/background.js` | `fetchExtWithSoftRetry` (1 retry on 502/503/504 or first network fail); `friendlyExtError` / `scrubClientText` (eco + OD scrub); SSE mid-cut → keep partial / friendly cut; used by 划词 stream, port chat stream, popup chat, follow-up |
| `internal/chrome-selection-ai/popup.js` | `port.onDisconnect` — keep partial tokens or show `streamCut` |
| `internal/chrome-selection-ai/i18n.js` | `streamCut` / `softBusy` 简/繁/EN |
| `internal/chrome-selection-ai/README.md` | v0.6.x API-178 note |
| `manifest.json` | co-shipped with siblings as **0.6.3** (API-177 anti-abuse + API-178) |

## Behavior

1. **Retry once** — initial POST only (not mid-SSE). Delay 500ms.
2. **Soft busy** — no raw `HTTP 503`, no Cloudflare HTML dumps.
3. **Disconnect** — empty stream →「连接已中断，请重试。」; partial → keep bubble.
4. **Eco** — scrub `deepseek-v4.1-flash-eco` from errors/deltas; `STREAM_DONE.model` always `deepseek-v4.1-flash`.

## Proofs

| Item | Path |
|------|------|
| Helper smoke (10/10) | `media/extension/api178-smoke.json` (+ `api178-smoke.mjs`) |
| Soft busy / cut / eco panels | `media/extension/api178-soft-busy.png` |
| Same (taller) | `media/extension/api178-proof-panels.png` |
| Proof HTML | `media/extension/api178-proof.html` |
| Flat zip | `media/extension/api178-cachedeep-chrome-selection-ai.zip` |

Live probe (2026-11-27 ~22:05 Asia/Taipei): client `…-eco` → **400** `Unknown model. Use deepseek-v4.1-flash.` (body has no eco id). Soft 503 path covered by API-174 gateway + extension mapping.

## Load

`chrome://extensions` → 开发者模式 → load `internal/chrome-selection-ai/` or unzip flat zip.

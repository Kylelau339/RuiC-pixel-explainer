---
cursor:
  subagentId: "bc-4fc12109-36b5-5e66-a1a2-52b32e43fbed"
---

# Live Eco image check

Read-only check on 2026-12-29, 16:47–16:49 Asia/Taipei. Host `83.229.125.201`. Channel keys were used on the VPS and are not recorded here. Routing, code, deploy, and channel mapping were not changed. After the probes, all five channel maps were unchanged.

## Answer

Yes. Live `deepseek-v4.1-flash-eco` accepted an image request today and answered a visible fact from the image on every OpenDesign channel CacheDeep uses: 1, 2, 4, 5, and 6.

`/v1/models` still lists Eco as text only on all five channels. Live CacheDeep image traffic still does not use Eco. The routing proxy sends image requests to `deepseek-v4.1-flash`, and New API rewrites that id to `deepseek-v4.1-flash-1214`.

## 1. Live upstream map and image routing

At 16:47 Asia/Taipei, channels 1, 2, 4, 5, and 6 were enabled, pointed at `https://amr-link.open-design.ai`, and had the same map:

```json
{"deepseek-v4.1-flash":"deepseek-v4.1-flash-1214","deepseek-v4.1-flash-eco":"deepseek-v4.1-flash-1214"}
```

Live `/opt/cachedeep/routing-proxy/server.js` still maps `text_simple` to `deepseek-v4.1-flash-eco` and every other pool, including vision, to `deepseek-v4.1-flash`.

Today's route-mix file recorded 3 requests with reason `image_parts`. Each was pool `vision`, client model `deepseek-v4.1-flash`, and proxy upstream model `deepseek-v4.1-flash`, status 200:

| Route-mix time (Asia/Taipei) | Matching consume log | Channel | Requested ability | Upstream model sent |
| --- | ---: | ---: | --- | --- |
| 11:06:54 | 97529 | 1 | `deepseek-v4.1-flash` | `deepseek-v4.1-flash-1214` |
| 11:08:06 | 97534 | 2 | `deepseek-v4.1-flash` | `deepseek-v4.1-flash-1214` |
| 11:09:04 | 97541 | 2 | `deepseek-v4.1-flash` | `deepseek-v4.1-flash-1214` |

Image requests therefore still leave CacheDeep as `deepseek-v4.1-flash-1214`. Both public Flash and the internal Eco ability are rewritten to 1214 on the channel map.

Plans used for this check, from the 16:41 Asia/Taipei quota read in `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/checks/eco-1214-and-plan-windows.md`: channels 1 and 2 are Plus; channels 4, 5, and 6 are Go.

## 2. Direct Eco image completions

Each probe went straight to OpenDesign with that channel's key and model id `deepseek-v4.1-flash-eco`. `temperature` 0, `stream` false. The first answered attempts used `max_tokens` 512. A 64-token cap returned HTTP 200 with empty content because Eco spent the budget on reasoning.

First image: 128×128 PNG, blue field, white cross. Prompt asked for the shape and its color.

| Channel | Plan | Started (Asia/Taipei) | HTTP | Latency | Returned model | Answer | Matches image |
| ---: | --- | --- | ---: | ---: | --- | --- | --- |
| 1 | Plus | 16:48:08 | 200 | 4,643 ms | `deepseek-v4.1-flash-eco` | `White cross` | yes |
| 2 | Plus | 16:48:57 | 200 | 2,452 ms | `deepseek-v4.1-flash-eco` | `cross, white` | yes |
| 4 | Go | 16:48:12 | 200 | 1,811 ms | `deepseek-v4.1-flash-eco` | `White cross` | yes |
| 5 | Go | 16:48:59 | 200 | 4,037 ms | `deepseek-v4.1-flash-eco` | `White cross` | yes |
| 6 | Go | 16:49:03 | 200 | 2,913 ms | `deepseek-v4.1-flash-eco` | `white cross` | yes |

Every successful first-image response counted 239 prompt tokens and finished with `stop`.

## 3. Non-solid scene image

Second image: 160×96 PNG, green left half, orange right half, black circle near the top. Prompt asked for the left color, the right color, and the top shape.

| Channel | Plan | Started (Asia/Taipei) | HTTP | Latency | Returned model | Answer | Matches image |
| ---: | --- | --- | ---: | ---: | --- | --- | --- |
| 1 | Plus | 16:48:29 | 200 | 5,480 ms | `deepseek-v4.1-flash-eco` | `Green, orange, circle.` | yes |
| 2 | Plus | 16:48:42 | 200 | 2,903 ms | `deepseek-v4.1-flash-eco` | `Left side: green. Right side: orange. Shape near top: circle.` | yes |
| 4 | Go | 16:49:16 | 200 | 1,985 ms | `deepseek-v4.1-flash-eco` | `Left side: green. Right side: orange. Shape near top: black circle.` | yes |
| 5 | Go | 16:48:45 | 200 | 4,755 ms | `deepseek-v4.1-flash-eco` | `Left side: Green / Right side: Orange / Black circle` | yes |
| 6 | Go | 16:49:18 | 200 | 2,653 ms | `deepseek-v4.1-flash-eco` | `Left: green. Right: orange. Shape near top: black circle.` | yes |

Every successful scene response counted 264 prompt tokens. Channels 4 and 6 first hit a 512-token cap, returned HTTP 200 with empty content, and answered correctly on the retry with `max_tokens` 1024. The table records those successful retries.

## 4. Model listing

At 16:47 Asia/Taipei, `GET /v1/models` returned HTTP 200 on all five channels. `deepseek-v4.1-flash-eco` was listed on each, with `architecture.input_modalities` `["text"]` and `output_modalities` `["text"]`. Channel 1 also listed `deepseek-v4.1-flash` and `deepseek-v4.1-flash-1214` with input modalities `["text", "image"]`.

The listing still says Eco is text only. The live completions show Eco can still read an image on these channels today.

## Limits

- These were short direct probes, one or two images per channel, not CacheDeep customer traffic.
- Eco's default reasoning can consume a small `max_tokens` budget and leave the visible answer empty even when HTTP status is 200.
- This check does not change the earlier advice to keep image routing on a model whose listing includes image input. It only confirms that Eco itself accepted and answered image requests on channels 1, 2, 4, 5, and 6 today.

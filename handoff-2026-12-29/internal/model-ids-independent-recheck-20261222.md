---
cursor:
  subagentId: "bc-33a79f88-1b62-5e2f-863b-959165ce0e20"
---

# Independent live recheck: CacheDeep upstream model ids

This recheck queried the live VPS and `https://api.cachedeep.com/v1` directly. Earlier reports were not used as evidence. Routing, mappings, containers, sell ratios, and billing were left unchanged. No secrets are recorded here.

- Recheck window: 2026-12-22 07:33–07:34 Asia/Taipei
- VPS: reachable (`root@83.229.125.201`)
- Public model id kept: `deepseek-v4.1-flash`
- Live OpenDesign channels probed: 1, 2, 4, 5, 6 (all `status=1`, base `https://amr-link.open-design.ai`)
- Channel 3: not present in live `channels`

## Named ids

On every live OpenDesign channel:

| id | works on this recheck |
| --- | --- |
| `deepseek-v4.1-flash-1214` | yes: listed, tiny completion HTTP 200 |
| `deepseek-v4.1-flash-eco` | no: not listed, tiny completion HTTP 404 `model_not_found` |

`deepseek-v4.1-flash` was also listed and returned HTTP 200 on every live channel.

## Current channel `model_mapping`

Read from live New API sqlite after the public proofs. All five live channels have the same mapping:

```json
{"deepseek-v4.1-flash":"deepseek-v4.1-flash-1214","deepseek-v4.1-flash-eco":"deepseek-v4.1-flash-1214"}
```

Live channel `models` on each of 1, 2, 4, 5, 6: `deepseek-v4.1-flash,deepseek-v4.1-flash-eco`.

## Public proof times (Asia/Taipei)

Both public `POST https://api.cachedeep.com/v1/chat/completions` calls used request model `deepseek-v4.1-flash`.

| proof | started | ended | HTTP | response `model` | content |
| --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-22 07:34:10 Asia/Taipei | 2026-12-22 07:34:10 Asia/Taipei | 200 | `deepseek-v4.1-flash` | `pong` |
| 2 | 2026-12-22 07:34:11 Asia/Taipei | 2026-12-22 07:34:12 Asia/Taipei | 200 | `deepseek-v4.1-flash` | `pong` |

## Raw per-channel results

Method: for each live channel, `GET {base}/v1/models` then `POST {base}/v1/chat/completions` with a tiny prompt `Reply with exactly: pong`, `max_tokens=8`, `temperature=0`, `stream=false`. Listed-or-not is from that channel's `/v1/models` body. Channel keys were used on the VPS and were not copied into this file.

Channel probe started 2026-12-22 07:33:41 Asia/Taipei. Finished 2026-12-22 07:33:52 Asia/Taipei.

### Channel 1 (`進階自訂`)

- `GET /v1/models`: HTTP 200, 64 ids
- listed: `deepseek-v4.1-flash-1214` yes; `deepseek-v4.1-flash-eco` no; `deepseek-v4.1-flash` yes

| requested id | listed | completion started (Asia/Taipei) | HTTP | response model | finish | visible content |
| --- | --- | --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash-1214` | yes | 2026-12-22 07:33:41 | 200 | `deepseek-v4.1-flash-1214` | length | empty (`max_tokens=8`) |
| `deepseek-v4.1-flash-eco` | no | 2026-12-22 07:33:42 | 404 | none | none | none; `model_not_found` |
| `deepseek-v4.1-flash` | yes | 2026-12-22 07:33:42 | 200 | `deepseek-v4.1-flash` | length | empty (`max_tokens=8`) |

404 body:

```json
{"error":{"code":"model_not_found","message":"[code=model_not_found] The requested model was not found.","type":"model_not_found"}}
```

### Channel 2 (`OD Go Plus #2`)

- `GET /v1/models`: HTTP 200, 75 ids
- listed: `deepseek-v4.1-flash-1214` yes; `deepseek-v4.1-flash-eco` no; `deepseek-v4.1-flash` yes

| requested id | listed | completion started (Asia/Taipei) | HTTP | response model | finish | visible content |
| --- | --- | --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash-1214` | yes | 2026-12-22 07:33:44 | 200 | `deepseek-v4.1-flash-1214` | length | empty (`max_tokens=8`) |
| `deepseek-v4.1-flash-eco` | no | 2026-12-22 07:33:45 | 404 | none | none | none; `model_not_found` |
| `deepseek-v4.1-flash` | yes | 2026-12-22 07:33:45 | 200 | `deepseek-v4.1-flash` | length | `p` |

404 body: same `model_not_found` object as channel 1.

### Channel 4 (`OD Go Plus #3`)

- `GET /v1/models`: HTTP 200, 17 ids
- listed: `deepseek-v4.1-flash-1214` yes; `deepseek-v4.1-flash-eco` no; `deepseek-v4.1-flash` yes

| requested id | listed | completion started (Asia/Taipei) | HTTP | response model | finish | visible content |
| --- | --- | --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash-1214` | yes | 2026-12-22 07:33:46 | 200 | `deepseek-v4.1-flash-1214` | length | empty (`max_tokens=8`) |
| `deepseek-v4.1-flash-eco` | no | 2026-12-22 07:33:47 | 404 | none | none | none; `model_not_found` |
| `deepseek-v4.1-flash` | yes | 2026-12-22 07:33:47 | 200 | `deepseek-v4.1-flash` | length | `p` |

404 body: same `model_not_found` object as channel 1.

### Channel 5 (`OD Go Plus #5`)

- `GET /v1/models`: HTTP 200, 17 ids
- listed: `deepseek-v4.1-flash-1214` yes; `deepseek-v4.1-flash-eco` no; `deepseek-v4.1-flash` yes

| requested id | listed | completion started (Asia/Taipei) | HTTP | response model | finish | visible content |
| --- | --- | --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash-1214` | yes | 2026-12-22 07:33:48 | 200 | `deepseek-v4.1-flash-1214` | length | empty (`max_tokens=8`) |
| `deepseek-v4.1-flash-eco` | no | 2026-12-22 07:33:49 | 404 | none | none | none; `model_not_found` |
| `deepseek-v4.1-flash` | yes | 2026-12-22 07:33:49 | 200 | `deepseek-v4.1-flash` | length | `p` |

404 body: same `model_not_found` object as channel 1.

### Channel 6 (`OD Go Plus #5`)

- `GET /v1/models`: HTTP 200, 17 ids
- listed: `deepseek-v4.1-flash-1214` yes; `deepseek-v4.1-flash-eco` no; `deepseek-v4.1-flash` yes

| requested id | listed | completion started (Asia/Taipei) | HTTP | response model | finish | visible content |
| --- | --- | --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash-1214` | yes | 2026-12-22 07:33:50 | 200 | `deepseek-v4.1-flash-1214` | length | empty (`max_tokens=8`) |
| `deepseek-v4.1-flash-eco` | no | 2026-12-22 07:33:51 | 404 | none | none | none; `model_not_found` |
| `deepseek-v4.1-flash` | yes | 2026-12-22 07:33:51 | 200 | `deepseek-v4.1-flash` | length | `p` |

404 body: same `model_not_found` object as channel 1.

### Channel 1 follow-up (same 1214 id, `max_tokens=64`)

A later channel-1 call at 2026-12-22 07:34:09 Asia/Taipei with `max_tokens=64` returned HTTP 200, response model `deepseek-v4.1-flash-1214`, content `pong`. The earlier empty visible content on `max_tokens=8` 1214 calls matched reasoning-token use (`finish_reason=length`), not a failed completion.

## Two public proofs (raw)

Auth: live `GET https://api.cachedeep.com/v1/models` returned HTTP 200 and listed only `deepseek-v4.1-flash`. Public completions used an existing enabled admin smoke token (name `api235b-smoke-1796287648`, id 300). Token value omitted.

Request body for both proofs:

```json
{"model":"deepseek-v4.1-flash","messages":[{"role":"user","content":"Reply with exactly: pong"}],"max_tokens":64,"temperature":0,"stream":false}
```

### Proof 1

- URL: `https://api.cachedeep.com/v1/chat/completions`
- Started: 2026-12-22 07:34:10 Asia/Taipei (`2026-12-21T23:34:10.115959Z`)
- Ended: 2026-12-22 07:34:10 Asia/Taipei (`2026-12-21T23:34:10.950840Z`)
- Elapsed: 834 ms
- HTTP: 200
- Response `model`: `deepseek-v4.1-flash`
- Content present: yes (`pong`)
- Completion id: `chatcmpl-od-e6593099e8cf46fc864549c3000b336a`

Raw body:

```json
{"created":1797896050,"object":"chat.completion","usage":{"prompt_tokens":36,"prompt_tokens_details":{"cached_read_tokens":0,"cached_tokens":0},"completion_tokens":25,"completion_tokens_details":{"reasoning_tokens":22},"total_tokens":61},"id":"chatcmpl-od-e6593099e8cf46fc864549c3000b336a","model":"deepseek-v4.1-flash","choices":[{"index":0,"finish_reason":"stop","message":{"role":"assistant","content":"pong","reasoning":"We need need reply exactly pong. The user says Reply exactly: pong. Need no markdown.","reasoning_details":[{"index":0,"type":"reasoning.text","text":"We need need reply exactly pong. The user says Reply exactly: pong. Need no markdown."}],"reasoning_content":"We need need reply exactly pong. The user says Reply exactly: pong. Need no markdown."}}]}
```

### Proof 2

- URL: `https://api.cachedeep.com/v1/chat/completions`
- Started: 2026-12-22 07:34:11 Asia/Taipei (`2026-12-21T23:34:11.951302Z`)
- Ended: 2026-12-22 07:34:12 Asia/Taipei (`2026-12-21T23:34:12.728229Z`)
- Elapsed: 777 ms
- HTTP: 200
- Response `model`: `deepseek-v4.1-flash`
- Content present: yes (`pong`)
- Completion id: `chatcmpl-od-b551d796f8bf402d87739711634091b3`

Raw body:

```json
{"created":1797896052,"object":"chat.completion","usage":{"prompt_tokens":36,"prompt_tokens_details":{"cached_read_tokens":0,"cached_tokens":0},"completion_tokens":13,"completion_tokens_details":{"reasoning_tokens":10},"total_tokens":49},"id":"chatcmpl-od-b551d796f8bf402d87739711634091b3","model":"deepseek-v4.1-flash","choices":[{"index":0,"finish_reason":"stop","message":{"role":"assistant","content":"pong","reasoning":"We need answer exactly pong. Need comply.","reasoning_details":[{"index":0,"type":"reasoning.text","text":"We need answer exactly pong. Need comply."}],"reasoning_content":"We need answer exactly pong. Need comply."}}]}
```

## Unchanged live state

Public completions succeeded, so no routing, mapping, container, sell-ratio, or billing change was made. Mapping re-read after the proofs matched the mapping read before the channel probes.

---
cursor:
  subagentId: "bc-47f8f6ef-7db0-5a80-822f-30c3a14f2479"
---

# API-145 — Users 64/65 「100% Flash」诊断

**Date:** 2026-11-23 (UTC) · **Diagnose only**（未改 live `T_simple` / routing）

## Verdict（给 Kyle）

| 问题 | 答案 |
|------|------|
| 64/65 真是 100% flash？ | **64：是（87/87 = 100%）**。**65：几乎是（256 flash + 3 eco = 98.8%）** — Admin 一眼像 100%。 |
| Eco rewrite 坏了吗？ | **没有。** Live `enable_heuristic=true`，`T_simple=65`；probe `hi` → eco；65 早盘 3 笔已写到 `deepseek-v4.1-flash-eco`。 |
| 根因 | **Vision 硬规则（`image_parts`）吃掉绝大部分请求 → 强制 flash**；剩下来的长上下文 agent 回合分数 **≥65 → text_full/flash**。不是客户端硬点 eco、不是 Admin 把 eco 显示成 flash、不是免费窗改路由。 |
| 路由「不完善」？ | **半完善：MVP rewrite 可用，产品级目标未完成。** 见下文 gaps。 |

## 用户身份

| id | username | email | created (UTC) | balance | used_quota | request_count | notes |
|----|----------|-------|---------------|---------|------------|---------------|-------|
| **64** | `mama` | `m2583850212@163.com` | 2026-11-23 08:12:18 | **1.5 Deep** (`quota=75000`) | **0**（免费窗 / CacheRatio0） | 87 | inviter=0 |
| **65** | `wuming123abc` | `2873049728@qq.com` | 2026-11-23 08:19:29 | **1.5 Deep** | **0** | 259 | **inviter_id=64** |

Token names: 64=`11`；65=`diannao`（多 key）。

## 数字：flash vs eco

### Admin usage API（24h = 全量，账号今日新建）

| User | flash req | eco req | flash % | tokens |
|------|-----------|---------|---------|--------|
| 64 | **87** | **0** | **100%** | 7.45M |
| 65 | **256** | **3** | **98.8%** | 32.7M |

65 的 3 笔 eco（consume logs）：

| log id | UTC | prompt_tok | JSONL reason |
|--------|-----|------------|--------------|
| 8083 | 08:23:36 | 161 | `score 8 < T_simple 65` |
| 8084 | 08:23:38 | 13209 | `score 58 < T_simple 65` |
| 8086 | 08:23:47 | 13326 | `score 62 < T_simple 65` |

之后 prompt 飙到 **~12万–19万**；几乎不再低于阈值。

### Prompt 体量（为何分数高）

| user | n | min prompt | avg | max | ≥50k |
|------|---|------------|-----|-----|------|
| 64 | 87 | 15218 | ~84k | 132695 | 62 |
| 65 | 259 | 161 | ~126k | 188725 | 244 |

## 根因（proxy JSONL × auth_fp）

`auth_fp` = sha256(`Authorization` header)[:12]。

| user | auth_fp | JSONL n | pools | 主导 reason |
|------|---------|---------|-------|-------------|
| **64** | `cf0c86f7e284` | **87** | **vision 87 (100%)** | `image_parts` 80 + `vision_capability_ask` 7 |
| **65** | `61d75cbd8bbe` | **260** | vision **213** / text_full **44** / text_simple **3** | `image_parts` 213；text scores 68–85≥65（44）；eco 仅 3 |

决策链（live `decidePool`）：

1. `image_url` / vision-capability-ask → **`vision` → flash**（不跑 ComplexityScore）
2. else score **&lt; 65** → `text_simple` → rewrite **`deepseek-v4.1-flash-eco`**
3. else → `text_full` → flash

**结论拆解：**

| 假说 | 成立？ |
|------|--------|
| 客户端总是硬请求 flash、绕过 eco？ | **否** — client_model 均为公开 id `deepseek-v4.1-flash`；eco 靠 proxy rewrite。 |
| Heuristic 对他们永远 ≥65？ | **对 64：未评分（全 vision）**。**对 65：非 vision 时多数 ≥65**；仅开局 3 次 &lt;65。 |
| Eco rewrite 坏了？ | **否** — live 配置正确；65 有 3 eco；loopback `hi` → eco。 |
| Eco==flash 同 channel → Admin 显示 flash？ | **否（显示层）** — Admin 用 New API `model_name`；eco 会单独计数。同 channel 只影响 **上游成本/包额**，不造成「假 100% flash」。 |
| 免费窗 quirk？ | **否** — 只让 `quota`/`spent_deep=0`；不改 pool。 |
| 其他 | Cursor/agent **多模态/带图** 流量触发 vision 硬规则是主因。 |

## 全站对比：他们是 outlier 吗？

**不是。** Eco 全站本来就接近零。

| Source (24h) | flash | eco | notes |
|--------------|-------|-----|-------|
| New API consume | 1996 (**98.6%**) | 29 (**1.4%**) | |
| Admin route-mix models | ~95.8% / 4.2% | | request_pct 口径含 proxy/jsonl |
| JSONL pools | vision **1951** / text_simple 88 / text_full 44 | | vision 主导 |
| Process counters（自 04:30Z restart） | 947 flash / **3** eco | | 与 65 的 3 eco 对齐；此前 probe burst 在 restart 前 |

今日 JSONL 另有 `auth_fp=985dcdce0f8d` 的 **~85× `score 0` eco**（大量 HTTP 400）— 像压测/探活，**不是** 64/65，会抬高 jsonl eco 计数相对 consume。

## Live routing-proxy 配置

| Knob | Live |
|------|------|
| `enable_heuristic` | **true** |
| `T_simple` | **65** |
| Health | ok；`free_api.active=true`（in_window, rpm 80） |
| Eco model | `deepseek-v4.1-flash-eco`（rewrite 后进 New API） |
| Channel | **单一** id=1 `進階自訂`，models 含 flash+eco，`model_mapping` 空，`base_url=https://amr-link.open-design.ai` |

Smoke（container）：`hi` → text_simple/eco；`image_url` → vision/flash；`能看圖嗎` → vision/flash。

## 路由是否「不完善」？

**Yes — 精确说法：MVP 可用，产品目标未完成。**

### 已 work

- 公开只暴露 flash；内部 eco id rewrite
- Heuristic + `T_simple=65` 在跑
- Vision 硬规则在跑
- Admin / consume 能按 `model_name` 分 flash/eco
- 简单短文本确实会进 eco（65 的 3 笔 + probe）

### TODO / gaps（已知，非本次回归）

1. **真实 agent 流量几乎不进 eco** — vision `image_parts` + 超长上下文分数封顶（API-120 同结论；T 已从 40→57→65 仍不够）
2. **Eco 与 flash 同 upstream channel** — OD 0.27× 供应商节省未硬落地；客户 Deep 单价也不因 eco 变便宜
3. **Sticky affinity** — config 有 `sticky_ttl_seconds`，`server.js` 未真正用（与本次 100% flash 无关）
4. **Scorer 吃全 conversation** — Cursor 系统/工具/历史把「最后一句很简单」也打成高分（可选：last-user-only / strip boilerplate）

### 可选下一步（需 Kyle 拍板；本次未改 live）

1. **收紧 vision**：仅当本轮 user 含图才 `image_parts`（若客户端在历史里留图导致误伤）
2. **改分**：对 agent 流量只打分 last user（或忽略 tools/system 长度）
3. **再抬 `T_simple`** — 对纯文本有用，**救不了 64 这种 100% vision**
4. **拆 OD eco channel / mapping** — 兑现供应商侧 eco 包额

## Evidence paths

- Report: `internal/api145-users-64-65-flash-routing.md`
- Numbers dump: `media/admin/api145-usage-evidence.json`
- Prior: `internal/api120-eco-routing-verify.md`, `internal/api127-eco-tsimple-65-ship.md`
- Prefs: `preferences.md`（T_simple=65；eco internal-only；same channel until split）

**No live config change.** Diagnose-only.

---
cursor:
  subagentId: "bc-80b3061c-96b1-5823-b945-a31274451869"
---

# Ship: API-128 — Extension popup + login bind redesign

Updated: 2026-11-22 (UTC) · **COMPLETE** (extension **v0.3.1**; chip gap fix + site tokens; flat zip rebuilt; proofs re-shot)

## Goal

Production Chrome MV3 划词助手：toolbar **popup**（非整页选项）、去掉「连接设置」、登录绑定账户 Deep、划词条不挡字、多语言翻译 + thinking off、弹窗页内对话（仅当前页上下文）、CacheDeep 站点视觉 + 动效。

## Delivered

| Item | Path / detail |
|------|----------------|
| Source | `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/` (**v0.3.1**) |
| Flat zip | `media/extension/cachedeep-chrome-selection-ai.zip` + `artifacts/cachedeep-chrome-selection-ai.zip`（`manifest.json` at zip root） |
| Plan | `docs/chrome-extension-popup-redesign.md` |
| Prior plan pointer | `docs/chrome-selection-ai-plan.md` → API-128 |
| README | load steps + bind how-to updated |

### Extension UX

- `action.default_popup` → compact ~360×520 panel（划词 / 对话 / 设置）
- **无** API Key / Endpoint / 模型输入；硬编码官方 `https://api.cachedeep.com/v1` + `deepseek-v4.1-flash`
- 划词 chip：**优先选区下方**（保留上方阅读上下文）；仅当下方不够时翻到上方；`GAP=14` + `LINE_CLEAR=22`；硬保证不与选区矩形相交
- 翻译：14 种目标语言菜单；请求 `thinking: false`
- 弹窗对话：chat-demo 结构（消息流 + composer + 清空）；system 注入当前页 title/URL/可见正文/选区；**无 websearch**
- 书面语 UI；动效：弹窗 enter、tab panel、chip/card fade-scale、lime pulse loading

### Auth / bind

1. 每设备 **1 Deep** 试用不变（`/api/ext/trial/*`）
2. 用尽后弹窗 CTA → `https://cachedeep.com/console/?ext=1`
3. `bind-content.js` 读取 `cachedeep-newapi-session-v1` → `POST /api/ext/bind`
4. Sidecar 为用户创建 New API token `CacheDeep-Extension`，**sk 仅存服务端** `data/ext-binds.json`；扩展只存不透明 `cdx_…`
5. 划词 / 对话走 `POST /api/ext/chat` + `X-CD-Ext-Token`
6. 退出绑定：`CD_LOGOUT` 清本地令牌；可选 `POST /api/ext/unbind`

### Sidecar (VPS live)

| Item | Value |
|------|-------|
| Host | `root@83.229.125.201` |
| Path | `/opt/cachedeep/opcpay-sidecar` |
| New | `lib/ext-bind.js` + routes `/bind` `/account` `/unbind` `/chat` |
| Rebuild | `docker compose build` + recreate（image bake，非 volume mount） |
| Health | `https://cachedeep.com/api/ext/health` → `bind: true`, `bind_model: deepseek-v4.1-flash` |
| Smoke | bind without session → 401 `missing_session`; invalid `cdx_` → 401 |

Store mirror: `internal/opcpay-sidecar/`.

## Proof screenshots

| Shot | Path |
|------|------|
| Popup idle / trial | `media/extension/popup-idle.png` |
| Popup chat | `media/extension/popup-chat.png` |
| Popup bound | `media/extension/popup-bound.png` |
| Selection chip clear of text | `media/extension/selection-chip-clear.png` |
| Translate language menu | `media/extension/translate-lang-menu.png` |

(Proof HTML helpers under `media/extension/_proof-*.html` / `_proof-panels/`.)

## Kyle load + bind how-to

1. Chrome → `chrome://extensions` → 开发者模式 → **加载已解压的扩展程序**  
   或解压 `media/extension/cachedeep-chrome-selection-ai.zip`（确保 `manifest.json` 在根）。
2. 点工具栏 CacheDeep 图标打开弹窗（不是整页选项）。
3. 划词试用；或弹窗「前往控制台登录」。
4. 控制台登录后，带 `?ext=1` 的页面会自动绑定；回到弹窗点「刷新状态」应显示账户 Deep。
5. **不要**再找「连接设置」或粘贴 sk-。

## Leftover risk

- Bind depends on console `localStorage` session (`cachedeep-newapi-session-v1`)；若用户未登录或 JWT 过期，需先登录再打开 `?ext=1`。
- New API token create/reveal must succeed with user Bearer；若上游改 API 形状，bind 会 502。
- 弹窗对话默认非流式（一次返回）；SSE 管线已在 sidecar `/chat?stream=true` 预留，扩展未接流式 UI。
- 证明截图为 UI proof（headless 渲染真实 popup/content CSS），非 Chrome 工具栏实机录屏。
- Chrome 无法阻止刷机 / 多配置文件农场（试用诚实上限不变）。

## Fix pass (post-review blockers)

| Blocker | Fix |
|---------|-----|
| Chip overlapped body text above highlight | Prefer **below** selection; require chip+GAP+line clearance; hard non-intersect with selection rect |
| Brand surfaces | Popup/chip use site dark tokens: `--volt-paper #0c0c0c`, `--volt-surface #161616`, `--volt-main #c4f041`, Saans/Geist stack |

### Re-shot proofs (pass)

| Shot | Path | Check |
|------|------|-------|
| Chip clear | `media/extension/selection-chip-clear.png` | Chip **below** blue highlight; labeled **gap 14px**; lead + highlight + subline readable |
| Lang menu | `media/extension/translate-lang-menu.png` | Menu under chip; same gap |
| Popup idle / chat / bound | `media/extension/popup-*.png` | paper/surface + lime CTA |

Flat zip rebuilt: `media/extension/cachedeep-chrome-selection-ai.zip` + `artifacts/` (v0.3.1).

## Out of scope

- Chrome Web Store 上架  
- PR（本 Project 无 app repo）  
- NTP / 主页劫持 / 联网搜索  

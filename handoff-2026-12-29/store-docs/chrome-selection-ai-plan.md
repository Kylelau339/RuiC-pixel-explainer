# CacheDeep Chrome 划词助手 — MVP 计划

Updated: 2026-11-22 · Task **API-125**（接续 API-124）

> **接续成品：** 工具栏 popup + 登录绑定 + 去连接设置 — 见 [`docs/chrome-extension-popup-redesign.md`](./chrome-extension-popup-redesign.md)（**API-128**）。本文保留设备试用账本设计；登录后路径已改为 bind token，不再要求粘贴 API Key。

## Goals

- 提供真实 AI 能力：选中网页文字后可 **总结 / 翻译 / 解释**。
- CacheDeep 作为不可见后端（OpenAI 兼容 `/v1/chat/completions`）；产品定位为 **AI 划词助手**，不是「中转站」或薄壳推广插件。
- 遵守 Chrome Web Store 政策：不劫持新标签页 / 主页、不自动弹窗促销、不改搜索引擎。
- 公开文案使用書面語（不写口语粤语）。
- **每设备 1 Deep 试用**（服务端强制账本），用尽后引导登录控制台并粘贴用户 API Key。

## Non-goals (MVP)

- 侧边栏、命令面板、全页阅读模式
- Chrome Web Store 正式上架（本阶段仅本地 unpacked 加载）
- 扩展内嵌账号密码登录（登录在 CacheDeep 控制台完成）

## Product shape

| 触点 | 行为 |
|------|------|
| 划词浮动钮 | 选中 ≥ 若干字符后，在选区旁出现轻量操作条：总结 / 翻译 / 解释 |
| 右键菜单 | `CacheDeep：总结` / `翻译` / `解释` |
| 结果浮层 | 页内卡片展示回复；可复制、关闭；试用耗尽时显示注册 / 登录 |
| 选项页 | 试用剩余 Deep、登录 CTA、API Key、可选自定义 Endpoint |

## Device trial（API-125，locked）

### Rules

| 规则 | 值 |
|------|-----|
| 额度 | **1 Deep / device** = **50 000** New API quota units = **$0.10** |
| 记账 | 服务端 sidecar ledger `ext_device:<sha256(salt:device_id)>` |
| `device_id` | 扩展首次启动用 `crypto.getRandomValues` 生成，存 `chrome.storage.local` |
| 扣减 | 按 Completions `usage` 估算配额（peak sell ratios，保守） |
| 用尽 | HTTP **402** + JSON `need_login` → 选项 / 结果卡引导控制台 |
| 登录后 | 用户粘贴 API Key → `https://api.cachedeep.com/v1`（账户余额） |
| 共用 Key | **禁止**写入扩展二进制；上游试用 Key 仅存 VPS `/opt/cachedeep/secrets/ext-trial.env` |

> 注：欢迎礼与设备试用均为 **1 Deep = 50 000** quota（欢迎礼曾为 1.5）。

### Routes（sidecar → Caddy）

| Method | Path | 说明 |
|--------|------|------|
| GET | `/api/ext/health` | 试用通道就绪 |
| POST | `/api/ext/trial/claim` | 领取 / 幂等回看本机账本 |
| GET/POST | `/api/ext/trial/status` | 查询剩余 |
| POST | `/api/ext/trial/chat` | 代理 chat（服务端 Key）并扣额度 |
| POST | `/api/ext/trial/revoke` | 站点管理员吊销设备 |

公开：`https://cachedeep.com/api/ext/*`（另 `api.cachedeep.com/ext*`）。

### Anti-abuse

| 措施 | 说明 |
|------|------|
| 服务端账本 | 从不信任客户端计数器 |
| 设备哈希入库 | 明文 `device_id` 不落盘 |
| 拒绝重复满额领取 | 同 `device_id` 仅首次授予 1 Deep |
| IP 领取软限 | 默认 5 claims / IP / UTC day |
| IP / 设备请求软限 | 默认 60 chats / IP / day · 40 / device / day |
| 上游池额度 | 试用 Key 自身 `remain_quota` 作农场硬顶 |
| 可吊销 | `POST /trial/revoke` + 轮换 `CD_EXT_TRIAL_KEY` |
| 软指纹 | `X-CD-Soft-Fp`（语言 / 时区 / platform）仅次级信号 |

### Honest limits（给 Kyle）

Chrome **无法**阻止决心刷机、多配置文件、虚拟机农场。「呢個機就要做好佢」= 把共用 Key 刮取路径堵死，并把花费绑到不透明 device 账本 + IP 软限；不能承诺「黑客用唔到」。

## Permissions（最小必要）

| Permission | 理由 |
|------------|------|
| `storage` | API Key、`device_id`、试用缓存 |
| `contextMenus` | 右键菜单三项动作 |
| `activeTab` | 用户手势后读写当前页选区 |
| Host: `https://api.cachedeep.com/*` | 用户 Key 默认 API |
| Host: `https://cachedeep.com/*` | 设备试用 sidecar |

**明确不申请：** `chrome_url_overrides`（NTP）、`homepage`、`search_provider`。

## Onboarding

1. 无 Key：首次划词自动领取本机 1 Deep 试用；选项页显示剩余。
2. 用尽：結果卡 / 选项页 CTA → [控制台](https://cachedeep.com/console/) 注册 / 登录 → 创建 API Key → 粘贴保存。
3. 默认 Base URL：`https://api.cachedeep.com/v1`；模型：`deepseek-v4.1-flash`。

## API contract（用户 Key 路径）

```
POST https://api.cachedeep.com/v1/chat/completions
Authorization: Bearer <user_api_key>
```

试用路径见上表 `/api/ext/trial/chat`（Bearer 仅在服务端）。

### Action system prompts（摘要）

| Action | System 意图 |
|--------|-------------|
| 总结 | 用简明書面語概括要点；保留关键数字与结论 |
| 翻译 | 译为通顺书面中文；专有名词可保留原文 |
| 解释 | 解释概念与上下文含义；避免冗长 |

选区长度建议上限：约 8 000 字符（超出截断并提示）。

## Abuse / rate limits（客户端软限）

| 限制 | 值 | 说明 |
|------|-----|------|
| 最短选区 | 8 字符 | 避免误触 |
| 最长选区 | 8 000 字符 | 超出截断 |
| 并发 | 1 | 新请求取消上一次 |
| 冷却 | 约 1.5 s | 同页连续点击防抖 |
| 本地日计数 | 软提示 ≥ 200 次/日 | 不硬拦 |

## Chrome Store listing copy（草案）

**名称：** CacheDeep 划词助手  

**简短描述：** 选中网页文字，一键总结、翻译、解释。新设备含 1 Deep 试用。  

**详细描述（書面語）：**  
CacheDeep 划词助手帮助你在阅读网页时快速理解内容。选中文字后，可通过浮动按钮或右键菜单进行总结、翻译或解释。每个浏览器配置可试用 1 Deep；用完后请在 CacheDeep 控制台创建 API Key 并在扩展选项中配置。本扩展不会更改新标签页、主页或默认搜索引擎，也不会自动弹出促销窗口。  

## Privacy / compliance checklist

- [x] 不做 NTP / 主页 / 搜索劫持
- [x] 不自动 popup 促销
- [x] 定位为 AI 工具，非「中转站」壳
- [x] 最小权限
- [x] 公开文案書面語
- [x] 设备试用服务端强制（无共享 Key 进扩展）
- [ ] 正式隐私政策页链接（上架前补）
- [x] Store 演示图 / Stageshow 动画（见 `media/extension/`）

## Scaffold location

`internal/chrome-selection-ai/` — Manifest V3 源码；加载方式见该目录 `README.md`。  
演示：`internal/chrome-selection-ai/demo-stageshow/` · Stageshow 源：`skills/stageshow/examples/cachedeep-selection/`。

## Ship notes

- API-124：`internal/api124-chrome-selection-ai-ship.md`
- API-125：`internal/api125-ext-device-trial-ship.md`

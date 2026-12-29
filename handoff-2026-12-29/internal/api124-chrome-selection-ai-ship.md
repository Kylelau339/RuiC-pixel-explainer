---
cursor:
  subagentId: "bc-b6446ed9-b25b-5c8b-bcaa-9f6e34e33145"
---

# Ship: API-124 — Chrome 划词总结 / 翻译插件（MVP）

Updated: 2026-11-21 (UTC) · **COMPLETE** (local unpacked only; **not** published to Chrome Web Store)

## Goal

真实 AI 划词工具（总结 / 翻译 / 解释），CacheDeep 作不可见后端。定位 AI 助手，非「中转站」；无 NTP / 主页劫持 / 自动促销弹窗。公开文案書面語。

## Deliverables

| Path | What |
|------|------|
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/docs/chrome-selection-ai-plan.md` | 计划：目标、权限、Key/Endpoint 引导、Store 文案草案、滥用限制 |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/` | MV3 扩展源码 |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai/README.md` | 加载 unpacked 说明 |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/selection-floating-result.png` | 划词条 + 结果卡演示截图 |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/options-page.png` | 选项页截图 |
| `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/media/extension/_demo-selection.html` | 截图用演示页（非运行时依赖） |

## Extension behavior

- 选中 ≥8 字 → 浮动条：总结 / 翻译 / 解释
- 右键菜单：CacheDeep → 三项动作
- `background.js` → `POST {endpoint}/chat/completions`，默认 `https://api.cachedeep.com/v1`，模型 `deepseek-v4.1-flash`
- 选项页：API Key、可改 Endpoint（optional host permission）、模型只读
- 客户端：8 000 字截断、1.5 s 冷却、单并发、日调用软提示 ≥200

## How Kyle loads it

1. Chrome → `chrome://extensions` → 开启 **开发者模式**
2. **加载已解压的扩展程序** → 选择目录：
   `/cursor/stores/bc-c97b58ef-771b-45e1-8893-8404732cb5d5/internal/chrome-selection-ai`
   （若 store 在本机另有挂载路径，选该挂载下的同名目录）
3. 扩展 **选项** → 粘贴 [控制台](https://cachedeep.com/console/) 创建的 API Key → 保存
4. 任意网页划词测试；缺 Key 时结果卡会引导打开选项

## Out of scope

- 未上架 Chrome Web Store
- 无侧边栏 / 命令面板
- 无 NTP / homepage / search 覆盖、无自动 popup 促销

## Prefs alignment

- AI tool，非「中转站」
- 书面语 UI
- 公开模型仅 `deepseek-v4.1-flash`
- 增长扩展意图见 `preferences.md`「Chrome growth extension」

#!/usr/bin/env node
/**
 * Idempotent official community forum seeder for CacheDeep (/community/).
 * Creates the CacheDeepOfficial staff profile (badge="staff") and 6 helpful,
 * honest official threads covering all 6 forum categories.
 *
 * Usage:
 *   node opcpay-sidecar/scripts/seed-official-community.mjs --dry-run
 *   node opcpay-sidecar/scripts/seed-official-community.mjs
 */
import crypto from "node:crypto";
import { openCommunityDb } from "../lib/community-db.js";

const OFFICIAL_PROFILE = Object.freeze({
  user_id: "cd_official_team",
  public_id: "u_cachedeep_official",
  handle: "CacheDeepOfficial",
  bio: "CacheDeep 官方團隊｜API 閘道、計費規則與開發者支援",
  badge: "staff",
});

const FORBIDDEN_TERMS = [
  /香港/i,
  /\bHKT\b/i,
  /\bHKD\b/i,
  /HK\$/i,
  /容災/,
  /\bfailover\b/i,
  /切換另一/,
  /開幕優惠/,
  /限時免費/,
  /sk-[A-Za-z0-9]{16,}/,
];

const POSTS = [
  {
    slug: "official-welcome-rules",
    category_slug: "general",
    pinned: 1,
    offset_min: 1,
    tags: ["官方公告", "版規", "新手必看"],
    title: "【官方】歡迎來到 CacheDeep 開發者社群（版規與交流指南）",
    body_md: [
      "歡迎加入 **CacheDeep 開發者社群**！這裡是給所有使用 `deepseek-v4.1-flash`、`kimi-k3.2-flash` 與 OpenAI 相容 API 開發者的開放交流空間。",
      "",
      "### 你可以怎麼使用這裡",
      "- **實測基準（benchmarks）**：分享你的快取命中率、首字延遲與長上下文消耗測試。",
      "- **使用技巧（tips）**：貼上 OpenCode、Cline、Roo Code、Cherry Studio 等工具的設定範例。",
      "- **模型對比（models）**：討論不同任務場景下兩個模型的表現與取捨。",
      "- **功能許願（requests）**：告訴我們你希望新增的功能或文件。",
      "- **作品展示（showcase）**：分享你打造的 Agent、腳本、擴充功能或工作流。",
      "",
      "### 基本版規（極簡原則）",
      "1. **禁止廣告、代充、拼車、返佣引流與詐騙資訊**（違規內容將直接隱藏並視情況禁言）。",
      "2. **請勿貼出 API 金鑰、密碼或個人隱私資訊**：若誤貼請立即前往控制台撤銷並更換金鑰。",
      "3. **尊重彼此、以數據說話**：歡迎真實回饋與批評，遇到異常請附上時間（`UTC+8`）與請求模型，方便我們排查。",
      "",
      "### 常見入口",
      "- 帳單、金鑰或連線異常（需一對一協助）：請於控制台開啟私人客服工單 → `/console/#support`",
      "- 近 90 日真實探測狀態 → `/status/`",
      "- 公開定價與試算 → `/pricing/`",
      "- 完整文件與接入說明 → `/docs/`",
      "",
      "註：新註冊帳號贈送 **3 Deep** 免費試用，且登入／註冊頁已預設提供免外連的**自建滑塊拼圖驗證**（亦可自由切換 Cloudflare 驗證）。祝使用愉快！",
    ].join("\n"),
  },
  {
    slug: "official-agent-quickstart-cache-tips",
    category_slug: "tips",
    pinned: 1,
    offset_min: 2,
    tags: ["OpenCode", "Cline", "快取命中"],
    title: "【官方教學】OpenCode / Cline / Roo Code / Cherry Studio 接入範本與高快取命中技巧",
    body_md: [
      "CacheDeep 閘道完全相容 **OpenAI Chat Completions 格式**，只要替換 Base URL、API Key 與模型名稱即可接入大多數開發工具。",
      "",
      "### 基本連線參數",
      "- **Base URL**：`https://api.cachedeep.com/v1`",
      "- **模型 ID**：`deepseek-v4.1-flash`、`kimi-k3.2-flash`",
      "- **API Key**：於 `/console/#tokens` 建立（建議為不同工具分開建 Key 方便統計）",
      "",
      "### OpenCode 設定範例（`opencode.json`）",
      "```json",
      "{",
      '  "provider": {',
      '    "cachedeep": {',
      '      "npm": "@ai-sdk/openai-compatible",',
      '      "name": "CacheDeep",',
      '      "options": {',
      '        "baseURL": "https://api.cachedeep.com/v1",',
      '        "apiKey": "${CACHEDEEP_API_KEY}"',
      "      },",
      '      "models": {',
      '        "deepseek-v4.1-flash": { "name": "DeepSeek V4.1 Flash" },',
      '        "kimi-k3.2-flash": { "name": "Kimi K3.2 Flash" }',
      "      }",
      "    }",
      "  }",
      "}",
      "```",
      "",
      "### Cline / Roo Code / Cherry Studio 設定要點",
      "- API Provider 選擇 **OpenAI Compatible**（自訂 OpenAI 相容服務）",
      "- Base URL 填入 `https://api.cachedeep.com/v1`",
      "- Model ID 填入 `deepseek-v4.1-flash` 或 `kimi-k3.2-flash`",
      "",
      "### 讓「快取命中永久 $0」省到極致的 3 個技巧",
      "1. **保持系統提示詞前綴穩定**：避免把「當前時間戳／隨機 ID」放在 system prompt 最前面，否則每一輪都會讓前綴快取失效。",
      "2. **同一個開發任務盡量續用同會話**：Agent 工具每一輪都會重帶大量上下文，命中部分直接 **$0 不計費**，成本差距可達數倍以上。",
      "3. **合理保留長上下文，避免過度頻繁壓縮**：每當對話突然重置，原本已快取的程式上下文就需要重新以未命中計價。",
      "",
      "歡迎在下方分享你的 `opencode.json`、Cursor 或其他客戶端設定心得！",
    ].join("\n"),
  },
  {
    slug: "official-model-comparison-pricing",
    category_slug: "models",
    pinned: 0,
    offset_min: 10,
    tags: ["deepseek-v4.1-flash", "kimi-k3.2-flash", "計費說明"],
    title: "【官方說明】deepseek-v4.1-flash 與 kimi-k3.2-flash 怎麼選？計費與速度差異全公開",
    body_md: [
      "為了讓大家選模型時不用猜，我們把兩款公開模型的價格、時段與實際特性一次列清楚：",
      "",
      "### 單價對照（每 1M tokens，USD）",
      "| 模型 | 時段 | 輸入・未命中 | 輸入・快取命中 | 輸出 |",
      "| --- | --- | --- | --- | --- |",
      "| `deepseek-v4.1-flash` | 離峰（官方高峰 `0.25×`） | `$0.075` | **`$0`（永久免費）** | `$0.30` |",
      "| `deepseek-v4.1-flash` | 高峰（官方高峰 `0.5×`） | `$0.15` | **`$0`（永久免費）** | `$0.60` |",
      "| `kimi-k3.2-flash` | 全日統一價 | `$0.15` | **`$0`（永久免費）** | `$0.60` |",
      "",
      "- **高峰時段（`UTC+8`／北京時間）**：週一至週五 `09:00–12:00`、`14:00–18:00`；週末與中國內地法定假日全日為離峰。",
      "- **統一顯示單位**：`1 Deep = $0.10` 帳本額度（固定參考 `0.67 CNY = 1 Deep`）；付費儲值之 Deep **永久不過期**。",
      "",
      "### 誠實補充：兩款模型的選擇建議",
      "- **`deepseek-v4.1-flash`**：日常寫程式、Agent 連續對話與高快取長上下文的主力選擇，離峰性價比最高。",
      "- **`kimi-k3.2-flash`**：適合希望切換不同寫作／推理風格或對比回答品質的場景。目前採用經濟版通道，**回應延遲較長屬於正常現象**；即時性要求極高的任務建議優先使用 `deepseek-v4.1-flash`（最新實測延遲請見 `/status/`）。",
      "",
      "### 儲值與日卡說明",
      "- **Deep 包（`10 / 30 / 50 / 100 / 500 Deep`）**：全部檔位均支援支付寶（OPCPay）與 Stripe（信用卡／微信支付，頁面顯示人民幣總價已含手續費，並附 `Invoice PDF`／`Receipt`）。",
      "- **DeepSeek 日卡通行證**：購買後先存入卡包，按下「啟用」才開始計時 24 小時（未啟用不過期）。性價比日卡 `¥9.9`（最高含 `250 Deep` 原價額度，2 併發、128k 輸入）；高速日卡 `¥19.9`（最高含 `400 Deep` 原價額度，4 併發、256k 輸入）。**日卡僅適用 `deepseek-v4.1-flash`，Kimi 仍按 Deep 計費。**",
    ].join("\n"),
  },
  {
    slug: "official-verify-cache-hit-zero",
    category_slug: "benchmarks",
    pinned: 0,
    offset_min: 20,
    tags: ["快取命中", "驗證教學", "延遲實測"],
    title: "【官方】如何自行驗證「快取命中永久 $0」與延遲？歡迎貼上你的實測",
    body_md: [
      "與其聽平台自吹，我們更建議開發者**親手驗證**。你可以用 30 秒確認 CacheDeep 的快取命中計費與實際速度：",
      "",
      "### 3 步自行複現",
      "1. 使用同一枚 API Key，連續發送兩次**包含相同長前綴**的請求（建議前綴 > 2,048 tokens，例如一段固定程式碼或文件摘要）。",
      "2. 檢查回應中的 `usage` 欄位（確認回傳命中 Token 數），並前往控制台 **`/console/#usage`** 查看該筆呼叫明細：你會看到「快取命中輸入」對應計費為 **`0.00`（`$0`）**，以及「較官方已省下」的累計對比。",
      "3. 同時可對照公開探測頁 **`/status/`**，檢視近 90 日兩款模型的真實可用率與耗時分布。",
      "",
      "### 歡迎回帖分享你的實測格式",
      "（本帖為官方驗證方法說明，不預設任何虛擬測試數字；歡迎真實用戶貼上自己的數據交流！）",
      "",
      "```text",
      "工具 / 客戶端：例如 OpenCode / Cline / Cherry Studio",
      "模型：deepseek-v4.1-flash 或 kimi-k3.2-flash",
      "場景：重構多檔專案 / 長文翻譯 / 日常問答",
      "快取命中率：__%",
      "體感首字延遲：約 __ 秒",
      "與先前官方或其他渠道的消耗對比：__",
      "```",
    ].join("\n"),
  },
  {
    slug: "official-feature-requests-thread",
    category_slug: "requests",
    pinned: 0,
    offset_min: 30,
    tags: ["功能許願", "產品建議"],
    title: "【官方】功能許願與改進集中帖（告訴我們你最需要什麼）",
    body_md: [
      "CacheDeep 持續根據真實開發者的回饋快速迭代。無論是控制台體驗、API 相容性、文件還是計費工具，歡迎直接在本帖留言告訴我們！",
      "",
      "### 目前我們特別想聽的方向",
      "- 還希望補上哪些工具的**一鍵接入教學**？（例如 VS Code 插件、IDE、CLI、翻譯工具、工作流平台）",
      "- 控制台 **`/console/#usage`** 還缺少哪些報表、匯出欄位或篩選條件？",
      "- 對於 **Deep 包、日卡通行證（含未來是否需要週卡／月卡）** 有什麼想法？",
      "- 註冊／登入驗證（自建滑塊拼圖 vs Cloudflare 驗證）在你的網路環境是否順暢？",
      "- 還有哪些希望支援的公開模型？",
      "",
      "### 回覆小格式（選填）",
      "- **需求描述**：你想解決什麼問題？",
      "- **使用頻率**：每天 / 每週 / 偶爾",
      "- **期望優先級**：急需 / 有的話更好",
      "",
      "我們會定期整理留言，並把實際上線的改進同步發布到更新日誌 `/changelog/`。",
    ].join("\n"),
  },
  {
    slug: "official-showcase-your-workflow",
    category_slug: "showcase",
    pinned: 0,
    offset_min: 40,
    tags: ["作品展示", "工作流", "DeepSelect"],
    title: "【官方】工具整合與作品展示區（歡迎分享你的工作流）",
    body_md: [
      "這個分類專門留給所有正在用 API 做出實用東西的開發者——不論是開源小工具、自動化腳本、寫程式工作流，還是 Chrome 擴充功能，都歡迎貼出來交流！",
      "",
      "### 官方先抛磚引玉",
      "- **DeepSelect**：CacheDeep 出品的 Chrome 划詞助手（詳見 `/deepselect/`），方便日常閱讀技術文件時快速翻譯、解釋與提煉重點，試用額度用完後可直接登入綁定帳號 Deep。",
      "",
      "### 分享時可以附上",
      "- 解決了什麼痛點、使用了哪款模型（`deepseek-v4.1-flash` / `kimi-k3.2-flash`）",
      "- 你的 Prompt 或快取結構設計（如何控制成本）",
      "- GitHub / 公開文件連結（本版支援 `github.com`、`gitlab.com`、`huggingface.co`、`npmjs.com`、`pypi.org` 等開發者白名單域名）",
      "",
      "嚴禁純推廣廣告或縮網址；實實在在的專案分享與踩坑心得永遠最受歡迎！",
    ].join("\n"),
  },
];

function assertSafeContent(post) {
  if (!post.title?.trim() || !post.body_md?.trim()) {
    throw new Error(`empty_content:${post.slug}`);
  }
  const combined = `${post.title}\n${post.body_md}`;
  for (const re of FORBIDDEN_TERMS) {
    if (re.test(combined)) {
      throw new Error(`forbidden_term:${post.slug}:${re}`);
    }
  }
  const fenceCount = (post.body_md.match(/```/g) || []).length;
  if (fenceCount % 2 !== 0) {
    throw new Error(`unclosed_code_fence:${post.slug}`);
  }
}

function sha256(str) {
  return crypto.createHash("sha256").update(String(str)).digest("hex");
}

const dryRun = process.argv.includes("--dry-run");
for (const p of POSTS) assertSafeContent(p);

const comm = openCommunityDb();
const db = comm.db;

try {
  const now = Date.now();
  let createdProfile = false;
  let inserted = 0;
  let skipped = 0;
  const actions = [];

  const existingProfile = db
    .prepare("SELECT user_id, badge, handle FROM forum_profiles WHERE user_id = ?")
    .get(OFFICIAL_PROFILE.user_id);

  if (!existingProfile) {
    createdProfile = true;
    actions.push(`CREATE_PROFILE ${OFFICIAL_PROFILE.handle} (badge=${OFFICIAL_PROFILE.badge})`);
  } else {
    actions.push(`KEEP_PROFILE ${existingProfile.handle} (badge=${existingProfile.badge})`);
  }

  for (const post of POSTS) {
    const exists = db
      .prepare("SELECT id, title FROM forum_threads WHERE author_id = ? AND slug = ? LIMIT 1")
      .get(OFFICIAL_PROFILE.user_id, post.slug);
    if (exists) {
      skipped += 1;
      actions.push(`SKIP #${exists.id} [${post.category_slug}] ${post.slug}`);
    } else {
      inserted += 1;
      actions.push(`INSERT [${post.category_slug}${post.pinned ? ",pinned" : ""}] ${post.slug} — ${post.title}`);
    }
  }

  if (!dryRun) {
    comm.tx(() => {
      if (!existingProfile) {
        db.prepare(
          `INSERT INTO forum_profiles(user_id, public_id, handle, bio, badge, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          OFFICIAL_PROFILE.user_id,
          OFFICIAL_PROFILE.public_id,
          OFFICIAL_PROFILE.handle,
          OFFICIAL_PROFILE.bio,
          OFFICIAL_PROFILE.badge,
          now - 60 * 60_000,
          now
        );
      } else if (existingProfile.badge !== "staff") {
        db.prepare("UPDATE forum_profiles SET badge = 'staff', updated_at = ? WHERE user_id = ?").run(
          now,
          OFFICIAL_PROFILE.user_id
        );
      }

      const findExisting = db.prepare(
        "SELECT id FROM forum_threads WHERE author_id = ? AND slug = ? LIMIT 1"
      );
      const insertThread = db.prepare(
        `INSERT INTO forum_threads(
          slug, author_id, category_slug, tags_json, title, body_md, body_hash,
          bench_json, status, pinned, last_activity_at, created_at, updated_at, hidden_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'published', ?, ?, ?, ?, '')`
      );

      for (const post of POSTS) {
        if (findExisting.get(OFFICIAL_PROFILE.user_id, post.slug)) continue;
        const ts = now - post.offset_min * 60_000;
        const info = insertThread.run(
          post.slug,
          OFFICIAL_PROFILE.user_id,
          post.category_slug,
          JSON.stringify(post.tags),
          post.title,
          post.body_md,
          sha256(post.body_md),
          post.pinned ? 1 : 0,
          ts,
          ts,
          ts
        );
        comm.modLog({
          actor: "seed-official-community",
          action: "seed_thread",
          targetType: "thread",
          targetId: info.lastInsertRowid,
          detail: { slug: post.slug, category: post.category_slug, pinned: Boolean(post.pinned) },
        });
      }
    });
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        dryRun,
        createdProfile,
        wouldInsertOrInserted: inserted,
        skipped,
        totalPlanned: POSTS.length,
        actions,
      },
      null,
      2
    )
  );
} finally {
  comm.close();
}

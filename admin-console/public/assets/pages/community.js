/**
 * Admin Console — #/community Moderation, Reports, Points & Configurable Risk Settings.
 * Swiss Neutral Monochrome UI; connects to /admin/api/community/* -> sidecar /api/pay/admin/community/*.
 */
import { act, ago, api, banner, btn, can, card, confirmBox, empty, formDialog, h, int, kpi, pill, tabView, table, time, toast, toggle } from "../ui.js";
import { sub } from "./shared.js";

const STATUS_PILL = {
  published: ["公開", "ok"],
  pending_review: ["待審", "warn"],
  hidden: ["已隱藏", "bad"],
  removed: ["已移除", "bad"],
  locked: ["已鎖定", "info"],
};

const REPORT_REASON = {
  ad_spam: "廣告/垃圾",
  scam_phishing: "詐騙/釣魚",
  secret_leak: "外洩金鑰",
  abuse: "騷擾攻擊",
  other: "其他",
};

function openMuteDialog(publicId, handle, ctx) {
  formDialog(`禁言用戶：@${handle}`, [
    { k: "muted", label: "狀態", type: "select", value: "true", options: [["true", "禁言"], ["false", "解除禁言"]] },
    { k: "durationHours", label: "時數（0 = 永久）", type: "number", min: 0, max: 8760, value: 24, when: (v) => v.muted === "true" },
    { k: "reason", label: "原因", span: 2, required: true, placeholder: "例如：重複發布代充廣告連結" },
  ], async (v) => {
    await act(`/community/users/${encodeURIComponent(publicId)}/mute`, {
      body: { muted: v.muted === "true", durationHours: Number(v.durationHours || 0), reason: v.reason },
    });
    toast(v.muted === "true" ? "已禁言" : "已解除禁言");
    ctx.reload();
  });
}

function openPointsAdjustDialog(ctx) {
  formDialog("積分調整 / 追回（Clawback）", [
    { k: "publicId", label: "社群公開 ID（u_...）", required: true, placeholder: "u_xxxxxxxx" },
    { k: "delta", label: "積分變動（負數為追回）", type: "number", min: -5000, max: 5000, step: 1, required: true },
    { k: "reason", label: "原因", required: true, span: 2, placeholder: "例如：verified_bench 或刷分追回" },
    { k: "debitDeepIfSpent", label: "若已兌換 Deep，同步扣除（選填，需 Owner）", type: "number", min: 0, max: 100, step: 0.1, span: 2 },
  ], async (v) => {
    await act("/community/points/adjust", { body: v });
    toast("積分已更新");
    ctx.reload();
  }, { danger: true });
}

export default async function (ctx) {
  const [ov, reports, threads, ledger, modLog] = await Promise.all([
    api("/community/overview"),
    api("/community/reports?status=open"),
    api("/community/threads?status=all&limit=60"),
    api("/community/points/ledger").catch(() => ({ items: [] })),
    api("/community/mod-log").catch(() => ({ items: [] })),
  ]);
  const s = ov.settings || {};

  const kpiStrip = h(
    "div",
    { class: "grid g4" },
    kpi("待審貼文", int(ov.pending_review), `${int(ov.pending_threads)} 串 · ${int(ov.pending_posts)} 回`, ov.pending_review ? "warnc" : ""),
    kpi("未結檢舉", int(ov.open_reports), `達 ${s.auto_hide_reports} 次自動隱藏`, ov.open_reports ? "neg" : ""),
    kpi("公開討論串", int(ov.published_threads), `24h 新增 ${int(ov.posts_24h)} 則`),
    kpi("禁言用戶", int(ov.muted_users), s.rewards_enabled ? "積分回饋：開啟" : "積分回饋：關閉")
  );

  const queueTab = () => {
    const pendingItems = (threads.items || []).filter((t) => t.status === "pending_review" || t.status === "hidden");
    return [
      kpiStrip,
      card(
        "未處理檢舉佇列",
        table(
          [
            { t: "目標", f: (r) => [`${r.target_type} #${r.target_id}`, sub(r.target?.title || r.target?.excerpt || "已刪除")] },
            { t: "作者", f: (r) => (r.target ? h("span", { class: "mono" }, `@${r.target.author_handle}`) : "—") },
            { t: "檢舉原因", f: (r) => [pill(REPORT_REASON[r.reason] || r.reason, "warn"), sub(r.note || "")] },
            { t: "檢舉人", f: (r) => h("span", { class: "mono muted" }, `@${r.reporter_handle}`) },
            { t: "時間", f: (r) => ago(r.created_at) },
            {
              t: "處置",
              act: true,
              f: (r) =>
                h(
                  "div",
                  { class: "row" },
                  btn("駁回檢舉", async () => {
                    await act(`/community/reports/${r.id}/resolve`, { body: { resolution: "dismiss" } });
                    toast("已駁回");
                    ctx.reload();
                  }, { sm: true, role: "operator", tone: "ghost" }),
                  btn("隱藏目標", async () => {
                    await act(`/community/reports/${r.id}/resolve`, { body: { resolution: "hide_target", reason: r.reason } });
                    toast("已隱藏");
                    ctx.reload();
                  }, { sm: true, role: "operator", tone: "danger" }),
                  r.target?.author_public_id
                    ? btn("禁言", () => openMuteDialog(r.target.author_public_id, r.target.author_handle, ctx), { sm: true, role: "operator" })
                    : null
                ),
            },
          ],
          reports.items || [],
          { emptyText: "目前沒有未結檢舉" }
        ),
        { flush: true }
      ),
      card(
        "待審與已隱藏討論",
        table(
          [
            { t: "標題", f: (t) => [t.title, sub(t.body_md.slice(0, 120))] },
            { t: "作者", f: (t) => [h("span", { class: "mono" }, `@${t.author.handle}`), sub(t.internal_ref)] },
            { t: "狀態", f: (t) => [pill(...(STATUS_PILL[t.status] || [t.status, ""])), sub(t.hidden_reason || "")] },
            {
              t: "處置",
              act: true,
              f: (t) =>
                h(
                  "div",
                  { class: "row" },
                  btn("核准公開", async () => {
                    await act(`/community/threads/${t.id}/moderate`, { body: { action: "approve" } });
                    toast("已公開");
                    ctx.reload();
                  }, { sm: true, role: "operator", tone: "primary" }),
                  btn("移除", async () => {
                    if (!(await confirmBox("移除討論", `將「${t.title}」標記為已移除？`, { ok: "移除", danger: true }))) return;
                    await act(`/community/threads/${t.id}/moderate`, { body: { action: "remove", reason: "violation" } });
                    toast("已移除");
                    ctx.reload();
                  }, { sm: true, role: "owner", tone: "danger" }),
                  btn("禁言", () => openMuteDialog(t.author.public_id, t.author.handle, ctx), { sm: true, role: "operator" })
                ),
            },
          ],
          pendingItems,
          { emptyText: "沒有待審或隱藏的討論串" }
        ),
        { flush: true }
      ),
    ];
  };

  const threadsTab = () => [
    card(
      "所有討論串",
      table(
        [
          { t: "ID / 標題", f: (t) => [t.pinned ? pill("置頂", "accent") : null, " ", t.title, sub(`#${t.id} · ${t.category} · ${t.reply_count} 回覆 · ${t.upvote_count} 讚`)] },
          { t: "作者", f: (t) => [h("span", { class: "mono" }, `@${t.author.handle}`), sub(`${t.internal_ref}${t.author_muted ? " · 已禁言" : ""}`)] },
          { t: "狀態", f: (t) => [pill(...(STATUS_PILL[t.status] || [t.status, ""])), sub(t.hidden_reason || "")] },
          { t: "建立", f: (t) => [time(t.created_at), sub(ago(t.created_at))] },
          {
            t: "管理",
            act: true,
            f: (t) =>
              h(
                "div",
                { class: "row" },
                btn(t.pinned ? "取消置頂" : "置頂", async () => {
                  await act(`/community/threads/${t.id}/moderate`, { body: { action: t.pinned ? "unpin" : "pin" } });
                  ctx.reload();
                }, { sm: true, role: "operator", tone: "ghost" }),
                btn(t.status === "locked" ? "解鎖" : "鎖定", async () => {
                  await act(`/community/threads/${t.id}/moderate`, { body: { action: t.status === "locked" ? "unlock" : "lock" } });
                  ctx.reload();
                }, { sm: true, role: "operator", tone: "ghost" }),
                t.status === "published"
                  ? btn("隱藏", async () => {
                      await act(`/community/threads/${t.id}/moderate`, { body: { action: "hide", reason: "admin_hide" } });
                      ctx.reload();
                    }, { sm: true, role: "operator", tone: "danger" })
                  : btn("恢復", async () => {
                      await act(`/community/threads/${t.id}/moderate`, { body: { action: "restore" } });
                      ctx.reload();
                    }, { sm: true, role: "operator", tone: "primary" }),
                btn(t.author_muted ? "解禁" : "禁言", () => openMuteDialog(t.author.public_id, t.author.handle, ctx), { sm: true, role: "operator" })
              ),
          },
        ],
        threads.items || [],
        { emptyText: "尚無討論資料" }
      ),
      { flush: true }
    ),
  ];

  const settingsTab = () => [
    h(
      "div",
      { class: "grid g2" },
      card(
        "核心開關（即時生效）",
        h(
          "div",
          { class: "gap-m" },
          [
            ["read_only", "唯讀維護模式（暫停新貼文與回覆）"],
            ["require_verified_email", "僅限已完成電郵驗證帳號發文"],
            ["rewards_enabled", "Phase 2 社群積分回饋（預設關閉）"],
          ].map(([k, label]) =>
            h(
              "div",
              { class: "row between" },
              h("span", {}, label),
              toggle(Boolean(s[k]), async (val, el) => {
                el.disabled = true;
                try {
                  await act("/community/settings", { method: "PUT", body: { [k]: val } });
                  s[k] = val;
                  toast(`${label}已${val ? "開啟" : "關閉"}`);
                } catch (e) {
                  el.checked = !val;
                  toast(e.message, "bad");
                } finally {
                  el.disabled = false;
                }
              }, { disabled: !can("owner"), label })
            )
          )
        ),
        { sub: can("owner") ? "切換後即時寫入 community.db" : "僅擁有者可修改設定" }
      ),
      card(
        "防濫發、冷卻與積分門檻",
        h(
          "div",
          { class: "gap-m" },
          h("p", { class: "muted" }, `新帳號冷卻 ${s.new_account_cooldown_h}h · 檢舉自動隱藏 ${s.auto_hide_reports} 次 · 信任外鏈需註冊 ${s.link_trust_age_days} 天且儲值 ${s.link_trust_spend_deep} Deep · 每日積分上限 ${s.points_daily_cap} · 每月 ${s.points_monthly_cap}`),
          btn("編輯參數與黑/白名單", () =>
            formDialog("編輯社群風控與積分參數", [
              { k: "new_account_cooldown_h", label: "新帳號冷卻（小時）", type: "number", min: 0, max: 720, value: s.new_account_cooldown_h },
              { k: "auto_hide_reports", label: "自動隱藏檢舉門檻", type: "number", min: 1, max: 20, value: s.auto_hide_reports },
              { k: "link_trust_age_days", label: "外鏈信任帳號天數", type: "number", min: 0, max: 365, value: s.link_trust_age_days },
              { k: "link_trust_spend_deep", label: "外鏈信任儲值 Deep", type: "number", min: 0, max: 10000, value: s.link_trust_spend_deep },
              { k: "points_daily_cap", label: "每日積分上限", type: "number", min: 0, max: 2000, value: s.points_daily_cap },
              { k: "points_monthly_cap", label: "每月積分上限", type: "number", min: 0, max: 20000, value: s.points_monthly_cap },
              { k: "points_per_deep", label: "幾積分兌換 1 Deep", type: "number", min: 10, max: 10000, value: s.points_per_deep },
              { k: "redeem_min_spend_deep", label: "兌換最低累積儲值 Deep", type: "number", min: 0, max: 10000, value: s.redeem_min_spend_deep },
              { k: "link_allowlist", label: "信任網域白名單（一行一個）", type: "textarea", rows: 4, mono: true, span: 2, value: (s.link_allowlist || []).join("\n") },
              { k: "domain_blocklist", label: "短網址／攔截網域（一行一個）", type: "textarea", rows: 4, mono: true, span: 2, value: (s.domain_blocklist || []).join("\n") },
              { k: "spam_terms", label: "廣告詐騙關鍵詞（自動轉待審，一行一個）", type: "textarea", rows: 4, mono: true, span: 2, value: (s.spam_terms || []).join("\n") },
            ], async (v) => {
              const splitLines = (t) => String(t || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
              await act("/community/settings", {
                method: "PUT",
                body: {
                  ...v,
                  link_allowlist: splitLines(v.link_allowlist),
                  domain_blocklist: splitLines(v.domain_blocklist),
                  spam_terms: splitLines(v.spam_terms),
                },
              });
              toast("社群設定已儲存");
              ctx.reload();
            }, { wide: true }),
          { sm: true, tone: "primary", role: "owner" })
        )
      )
    ),
    card(
      "積分帳本（Phase 2）",
      table(
        [
          { t: "時間", f: (l) => time(l.created_at) },
          { t: "用戶", f: (l) => [h("span", { class: "mono" }, `@${l.handle}`), sub(l.public_id)] },
          { t: "變動", r: true, f: (l) => h("span", { class: `mono ${l.delta < 0 ? "neg" : "pos"}` }, `${l.delta > 0 ? "+" : ""}${l.delta}`) },
          { t: "餘額", r: true, f: (l) => int(l.points_balance) },
          { t: "原因", f: (l) => [l.reason, sub(l.status)] },
          { t: "執行者", f: (l) => h("span", { class: "mono muted" }, l.created_by) },
        ],
        ledger.items || [],
        { emptyText: "尚無積分紀錄" }
      ),
      { flush: true, actions: btn("發放 / 追回積分", () => openPointsAdjustDialog(ctx), { sm: true, role: "owner", tone: "danger" }) }
    ),
    card(
      "管理操作紀錄",
      table(
        [
          { t: "時間", f: (m) => ago(m.at) },
          { t: "操作者", f: (m) => h("span", { class: "mono" }, m.actor) },
          { t: "動作", f: (m) => pill(m.action) },
          { t: "對象", f: (m) => `${m.target_type} ${m.target_id}` },
          { t: "明細", f: (m) => h("span", { class: "mono muted wrap-any" }, JSON.stringify(m.detail || {})) },
        ],
        modLog.items || [],
        { emptyText: "尚無管理紀錄" }
      ),
      { flush: true }
    ),
  ];

  await tabView(ctx, [["queue", `待審與檢舉${ov.badge ? ` (${ov.badge})` : ""}`], ["threads", "所有討論"], ["settings", "積分與風控"]], (t) => ({ queue: queueTab, threads: threadsTab, settings: settingsTab })[t]());
}

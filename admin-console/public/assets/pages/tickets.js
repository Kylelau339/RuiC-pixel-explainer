/**
 * Admin Console — #/tickets (Swiss Neutral Monochrome).
 * Split-pane support inbox, amber internal notes, AI draft approval bar,
 * customer context sidebar, and owner-only #/tickets?tab=mcp settings/tokens/audit.
 */
import {
  act,
  ago,
  api,
  banner,
  btn,
  can,
  card,
  confirmBox,
  copy,
  dialog,
  empty,
  formDialog,
  h,
  kv,
  pill,
  qs,
  search,
  seg,
  select,
  tabView,
  table,
  time,
  toast,
  toggle,
} from "../ui.js";
import { sub } from "./shared.js";

const STATUS_MAP = {
  open: ["新工單", "info"],
  waiting_admin: ["待回覆", "warn"],
  waiting_customer: ["待客戶", ""],
  resolved: ["已解決", "ok"],
  closed: ["已關閉", ""],
};
const PRIORITY_MAP = {
  low: ["低", ""],
  normal: ["一般", ""],
  high: ["高", "warn"],
  urgent: ["緊急", "bad"],
};
const CATEGORY_MAP = {
  billing: "儲值 / 帳單",
  api_error: "API / 模型錯誤",
  auth_key: "金鑰 / 登入",
  feature: "功能建議",
  account: "帳號異常",
  other: "其他",
};
const AI_MODE_OPTS = [
  ["auto_draft", "AI 草稿（需審核）"],
  ["paused", "暫停 AI"],
  ["human_approved", "允許低風險自動回覆"],
];
const ALL_SCOPES = [
  ["tickets:read", "讀取工單"],
  ["tickets:internal_read", "讀取內部備註"],
  ["tickets:draft", "建立草稿 / 備註"],
  ["tickets:triage", "標籤 / 優先級分流"],
  ["tickets:reply", "請求直接回覆（受安全模式限制）"],
  ["tickets:close", "請求關單（受安全模式限制）"],
];

const statusPill = (s) => pill(...(STATUS_MAP[s] || [s, ""]));
const prioPill = (p) => pill(...(PRIORITY_MAP[p] || [p, ""]));

export default async function (ctx) {
  const badge = await api("/tickets/badge").catch(() => ({
    unread: 0,
    open: 0,
    flagged: 0,
    pendingDrafts: 0,
  }));

  ctx.tools(
    badge.pendingDrafts ? pill(`待審草稿 ${badge.pendingDrafts}`, "warn") : null,
    badge.flagged ? pill(`風險標記 ${badge.flagged}`, "bad") : null,
    btn("重新整理", () => ctx.reload(), { sm: true })
  );

  async function inbox() {
    const view = ctx.params.filter || "all";
    const query = ctx.params.q || "";
    const selectedId = ctx.params.id || "";
    const filterParams = {
      q: query,
      unread_only: view === "unread" ? "1" : "",
      pending_drafts: view === "drafts" ? "1" : "",
      risk_flagged: view === "flagged" ? "1" : "",
      status: ["open", "waiting_admin", "waiting_customer", "resolved", "closed"].includes(view)
        ? view
        : "",
      limit: 50,
    };

    const listData = await api(`/tickets${qs(filterParams)}`);
    const detail = selectedId
      ? await api(`/tickets/${encodeURIComponent(selectedId)}`).catch(() => null)
      : listData.items?.[0]
        ? await api(`/tickets/${encodeURIComponent(listData.items[0].public_id)}`).catch(() => null)
        : null;

    const filterSeg = seg(
      [
        ["all", "全部"],
        ["unread", `未讀 ${badge.unread || 0}`],
        ["waiting_admin", "待回覆"],
        ["drafts", `待審草稿 ${badge.pendingDrafts || 0}`],
        ["flagged", `高風險 ${badge.flagged || 0}`],
        ["resolved", "已解決"],
        ["closed", "已關閉"],
      ],
      view,
      (v) => {
        ctx.setParams({ filter: v === "all" ? "" : v, id: "" });
        ctx.reload();
      },
      "工單篩選"
    );

    const searchInput = search(
      query,
      (v) => {
        ctx.setParams({ q: v });
        ctx.reload();
      },
      "搜尋工單編號、主旨或內容"
    );

    const listPane = h(
      "div",
      { class: "card", style: { overflow: "hidden" } },
      h(
        "div",
        { class: "card-h" },
        h("div", {}, h("h3", {}, `工單列表 (${listData.total || 0})`))
      ),
      listData.items?.length
        ? h(
            "div",
            { class: "list" },
            listData.items.map((t) => {
              const active = detail?.ticket?.public_id === t.public_id;
              return h(
                "button",
                {
                  type: "button",
                  class: "row between",
                  style: {
                    width: "100%",
                    textAlign: "left",
                    padding: "12px 14px",
                    border: "0",
                    borderBottom: "1px solid var(--line)",
                    background: active ? "var(--panel-2)" : "transparent",
                    cursor: "pointer",
                  },
                  onclick: () => {
                    ctx.setParams({ id: t.public_id });
                    ctx.reload();
                  },
                },
                h(
                  "div",
                  { class: "grow", style: { minWidth: 0 } },
                  h(
                    "div",
                    { class: "row", style: { gap: "6px", flexWrap: "wrap" } },
                    h("span", { class: "mono faint" }, t.public_id),
                    t.unread_by_admin > 0 ? pill("未讀", "warn") : null,
                    t.pending_drafts > 0 ? pill(`草稿 ${t.pending_drafts}`, "info") : null,
                    t.risk_flags?.length ? pill("風險", "bad") : null
                  ),
                  h(
                    "div",
                    {
                      style: {
                        fontWeight: t.unread_by_admin > 0 ? 650 : 500,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        marginTop: "3px",
                      },
                    },
                    t.subject
                  ),
                  h(
                    "div",
                    { class: "row", style: { gap: "6px", marginTop: "4px", fontSize: "12px" } },
                    statusPill(t.status),
                    prioPill(t.priority),
                    h("span", { class: "faint" }, ago(t.last_message_at))
                  )
                )
              );
            })
          )
        : empty("目前沒有符合條件的工單")
    );

    const threadPane = buildThreadPane(detail, ctx);

    return [
      h("div", { class: "filters", style: { display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" } }, searchInput, filterSeg),
      h(
        "div",
        {
          style: {
            display: "grid",
            gridTemplateColumns: "minmax(280px, 340px) minmax(0, 1fr)",
            gap: "16px",
            alignItems: "start",
          },
        },
        listPane,
        threadPane
      ),
    ];
  }

  function buildThreadPane(detail, ctx) {
    if (!detail?.ticket) return card("對話內容", empty("請從左側選擇一張工單"));
    const t = detail.ticket;
    const isOp = can("operator");

    const draftBoxes = (detail.messages || [])
      .filter((m) => m.approval_status === "draft")
      .map((d) => {
        const ta = h("textarea", {
          rows: 5,
          value: d.body_text,
          style: { width: "100%", marginTop: "8px" },
        });
        return h(
          "div",
          {
            style: {
              border: "1px solid var(--info-line)",
              background: "var(--info-soft)",
              padding: "12px",
              borderRadius: "var(--radius-sm)",
              marginBottom: "12px",
            },
          },
          h(
            "div",
            { class: "row between" },
            h("b", {}, "AI 草稿待審核（尚未發送給客戶）"),
            pill(d.sender_id, "info")
          ),
          d.risk_flags?.length
            ? h("div", { class: "faint sm-t", style: { marginTop: "4px" } }, `風險標記：${d.risk_flags.join("、")}`)
            : null,
          ta,
          isOp
            ? h(
                "div",
                { class: "row", style: { marginTop: "8px", gap: "8px" } },
                btn(
                  "核准並發送",
                  async () => {
                    await act(`/tickets/${encodeURIComponent(t.public_id)}/drafts/${d.id}/approve`, {
                      body: { body_text: ta.value },
                    });
                    toast("已核准並發送回覆");
                    ctx.badge();
                    ctx.reload();
                  },
                  { sm: true, tone: "primary" }
                ),
                btn(
                  "退回草稿",
                  async () => {
                    await act(`/tickets/${encodeURIComponent(t.public_id)}/drafts/${d.id}/reject`, {
                      body: {},
                    });
                    toast("已退回草稿");
                    ctx.badge();
                    ctx.reload();
                  },
                  { sm: true, tone: "danger" }
                )
              )
            : null
        );
      });

    const msgNodes = (detail.messages || [])
      .filter((m) => m.approval_status !== "draft")
      .map((m) => {
        const isNote = m.visibility === "internal_note";
        const isCustomer = m.sender_type === "customer";
        const bg = isNote
          ? "var(--warn-soft)"
          : isCustomer
            ? "var(--panel-2)"
            : "var(--panel)";
        const border = isNote
          ? "1px solid var(--warn-line)"
          : "1px solid var(--line)";
        const rejected = m.approval_status === "rejected";
        return h(
          "div",
          {
            style: {
              padding: "10px 12px",
              border,
              background: bg,
              borderRadius: "var(--radius-sm)",
              opacity: rejected ? 0.55 : 1,
            },
          },
          h(
            "div",
            { class: "row between", style: { marginBottom: "6px", fontSize: "12px" } },
            h(
              "div",
              { class: "row", style: { gap: "6px" } },
              h("b", {}, isNote ? `內部備註 · ${m.sender_display}` : m.sender_display),
              isNote ? pill("僅內部可見", "warn") : null,
              rejected ? pill("已退回", "bad") : null,
              m.email_notified_at ? pill("已寄信", "ok") : null
            ),
            h("span", { class: "faint" }, time(m.created_at))
          ),
          h("div", { style: { whiteSpace: "pre-wrap", wordBreak: "break-word" } }, m.body_text),
          m.attachments?.length
            ? h(
                "div",
                { class: "row", style: { gap: "8px", marginTop: "8px", flexWrap: "wrap" } },
                m.attachments.map((a) =>
                  h(
                    "a",
                    {
                      class: "btn sm",
                      href: `/admin/api/tickets/${encodeURIComponent(t.public_id)}/attachments/${a.id}`,
                      download: a.original_name,
                    },
                    `📎 ${a.original_name}`
                  )
                )
              )
            : null
        );
      });

    const replyBox = h("textarea", {
      rows: 4,
      placeholder: "輸入回覆內容（純文字，公開回覆將通知客戶電郵）…",
      style: { width: "100%" },
    });
    let replyMode = "public";
    const modeSeg = seg(
      [
        ["public", "公開回覆（寄信通知客戶）"],
        ["note", "內部備註（客戶不可見）"],
      ],
      replyMode,
      (v) => {
        replyMode = v;
        replyBox.placeholder =
          v === "note"
            ? "輸入內部備註（僅營運人員與具備權限的 MCP Token 可見）…"
            : "輸入回覆內容（純文字，公開回覆將通知客戶電郵）…";
      },
      "回覆類型"
    );

    const triageBar = isOp
      ? h(
          "div",
          { class: "row", style: { gap: "8px", flexWrap: "wrap", alignItems: "center" } },
          select(
            Object.entries(STATUS_MAP).map(([k, [l]]) => [k, l]),
            t.status,
            async (v) => {
              await act(`/tickets/${encodeURIComponent(t.public_id)}`, {
                method: "PUT",
                body: { status: v, mark_read: true },
              });
              toast("狀態已更新");
              ctx.badge();
              ctx.reload();
            },
            { "aria-label": "狀態" }
          ),
          select(
            Object.entries(PRIORITY_MAP).map(([k, [l]]) => [k, l]),
            t.priority,
            async (v) => {
              await act(`/tickets/${encodeURIComponent(t.public_id)}`, {
                method: "PUT",
                body: { priority: v },
              });
              toast("優先級已更新");
              ctx.reload();
            },
            { "aria-label": "優先級" }
          ),
          select(
            AI_MODE_OPTS,
            t.ai_mode,
            async (v) => {
              if (
                v === "human_approved" &&
                !(await confirmBox(
                  "允許低風險 AI 自動回覆？",
                  "僅在全域 AI 發送開關開啟、Token safe_mode=0 且非帳務/緊急/風險標記工單時才生效。",
                  { ok: "確認切換" }
                ))
              ) {
                ctx.reload();
                return;
              }
              await act(`/tickets/${encodeURIComponent(t.public_id)}`, {
                method: "PUT",
                body: { ai_mode: v },
              });
              toast("AI 模式已更新");
              ctx.reload();
            },
            { "aria-label": "AI 模式" }
          ),
          t.unread_by_admin > 0
            ? btn(
                "標為已讀",
                async () => {
                  await act(`/tickets/${encodeURIComponent(t.public_id)}`, {
                    method: "PUT",
                    body: { mark_read: true },
                  });
                  ctx.badge();
                  ctx.reload();
                },
                { sm: true, tone: "ghost" }
              )
            : null
        )
      : null;

    const contextCard = card(
      "客戶上下文",
      kv([
        ["客戶 ID", h("a", { href: `#/customers${qs({ id: t.newapi_user_id })}` }, `#${t.newapi_user_id}`)],
        ["遮罩電郵", t.user_email_masked || "—"],
        ["分類", CATEGORY_MAP[t.category] || t.category],
        ["關聯訂單", t.context?.order_id ? h("a", { href: `#/orders${qs({ q: t.context.order_id })}` }, t.context.order_id) : "—"],
        ["模型", t.context?.model || "—"],
        ["標籤", t.tags?.length ? h("div", { class: "chips" }, t.tags.map((x) => pill(x))) : "—"],
        ["建立時間", time(t.created_at)],
        ["首次回覆", t.first_response_at ? time(t.first_response_at) : "尚未回覆"],
      ])
    );

    return h(
      "div",
      { class: "stack" },
      t.risk_flags?.length
        ? banner("bad", `偵測到風險標記（強制草稿審核）：${t.risk_flags.join("、")}`)
        : null,
      card(
        `${t.public_id} · ${t.subject}`,
        h(
          "div",
          { class: "stack" },
          triageBar,
          draftBoxes,
          h("div", { class: "stack", style: { gap: "10px" } }, msgNodes),
          isOp
            ? h(
                "div",
                { class: "stack", style: { marginTop: "8px", gap: "8px" } },
                modeSeg,
                replyBox,
                h(
                  "div",
                  { class: "row between" },
                  h("span", { class: "faint sm-t" }, "內容會自動遮罩疑似金鑰與內部模型識別碼"),
                  btn(
                    "送出",
                    async () => {
                      const text = replyBox.value.trim();
                      if (!text) return toast("請輸入內容", "bad");
                      const ep = replyMode === "note" ? "note" : "reply";
                      await act(`/tickets/${encodeURIComponent(t.public_id)}/${ep}`, {
                        body: { body_text: text },
                      });
                      replyBox.value = "";
                      toast(replyMode === "note" ? "已新增內部備註" : "已回覆客戶");
                      ctx.badge();
                      ctx.reload();
                    },
                    { tone: "primary" }
                  )
                )
              )
            : null
        )
      ),
      contextCard
    );
  }

  async function mcpTab() {
    const isOwner = can("owner");
    const settingsRes = await api("/tickets/settings");
    const s = settingsRes.settings || {};
    const tokensRes = isOwner ? await api("/tickets/mcp/tokens") : { items: [] };
    const auditRes = can("operator") ? await api("/tickets/audit?limit=80") : { items: [] };

    const aiSendOn = s.ai_send_enabled === "1";

    const settingsCard = card(
      "安全開關與 SLA 設定",
      h(
        "div",
        { class: "stack" },
        h(
          "div",
          { class: "row between" },
          h(
            "div",
            {},
            h("b", {}, "全域 AI 直接發送開關（ai_send_enabled）"),
            h("div", { class: "faint sm-t" }, "預設關閉。關閉時所有 MCP send_reply 都會自動降級為草稿，必須由您按核准才寄出。")
          ),
          toggle(
            aiSendOn,
            async (v, el) => {
              if (
                v &&
                !(await confirmBox(
                  "開啟全域 AI 直接發送？",
                  "開啟後仍需同時滿足 Token safe_mode=0、工單 ai_mode=human_approved、且非帳務/緊急/風險標記工單才會自動送出。",
                  { ok: "確定開啟", danger: true }
                ))
              ) {
                el.checked = false;
                return;
              }
              await act("/tickets/settings", { method: "PUT", body: { ai_send_enabled: v } });
              toast(v ? "已開啟全域 AI 自動發送" : "已關閉（強制草稿模式）");
              ctx.reload();
            },
            { disabled: !isOwner, label: "全域 AI 直接發送開關" }
          )
        ),
        kv([
          ["繁中 SLA 說明", s.sla_text_zh],
          ["簡中 SLA 說明", s.sla_text_zh_hans],
          ["英文 SLA 說明", s.sla_text_en],
          ["附件總空間上限", `${s.upload_cap_mb || 200} MB`],
          ["新工單電郵防抖", `${s.email_debounce_min || 10} 分鐘`],
          ["每帳號進行中上限", `${s.max_open_tickets_per_user || 10} 張`],
        ])
      ),
      {
        actions: isOwner
          ? btn(
              "編輯設定",
              () =>
                formDialog(
                  "編輯客服 SLA 與限制",
                  [
                    { k: "sla_text_zh", label: "繁中 SLA 文案", value: s.sla_text_zh, span: 2 },
                    { k: "sla_text_zh_hans", label: "簡中 SLA 文案", value: s.sla_text_zh_hans, span: 2 },
                    { k: "sla_text_en", label: "英文 SLA 文案", value: s.sla_text_en, span: 2 },
                    { k: "upload_cap_mb", label: "附件總容量上限 (MB)", type: "number", min: 10, max: 5000, value: Number(s.upload_cap_mb || 200) },
                    { k: "email_debounce_min", label: "電郵通知防抖 (分鐘)", type: "number", min: 1, max: 1440, value: Number(s.email_debounce_min || 10) },
                    { k: "max_open_tickets_per_user", label: "每客戶進行中工單上限", type: "number", min: 1, max: 100, value: Number(s.max_open_tickets_per_user || 10) },
                  ],
                  async (v) => {
                    await act("/tickets/settings", { method: "PUT", body: v });
                    toast("設定已儲存");
                    ctx.reload();
                  },
                  { wide: true }
                ),
              { sm: true }
            )
          : null,
      }
    );

    const createTokenDialog = () =>
      formDialog(
        "建立本機 AI Agent MCP Token",
        [
          { k: "label", label: "名稱", value: "local-agent", required: true, span: 2 },
          {
            k: "scopes",
            label: "授權範圍",
            type: "multi",
            value: ["tickets:read", "tickets:draft", "tickets:triage"],
            options: ALL_SCOPES,
            span: 2,
          },
          { k: "safe_mode", label: "強制草稿安全模式（safe_mode=1，建議保持開啟）", type: "checkbox", value: true, span: 2 },
          { k: "expires_in_days", label: "有效天數（最多 90 天）", type: "number", min: 1, max: 90, value: 30 },
          { k: "daily_send_cap", label: "每日直接回覆上限", type: "number", min: 0, max: 200, value: 20 },
        ],
        async (v) => {
          const r = await act("/tickets/mcp/tokens", { body: v });
          dialog(
            "請立即複製此 Token（僅顯示一次）",
            h(
              "div",
              { class: "stack" },
              banner("warn", "請勿提交至 git 或傳給公開網頁。建議僅透過 SSH 通道連線 127.0.0.1:8790。"),
              h("div", { class: "mono", style: { wordBreak: "break-all", padding: "10px", background: "var(--panel-2)" } }, r.token),
              btn("複製 Token", () => copy(r.token), { tone: "primary" })
            )
          );
          ctx.reload();
        },
        { wide: true }
      );

    const tokenCard = isOwner
      ? card(
          "MCP Token 管理",
          table(
            [
              { t: "名稱", f: (x) => [x.label, sub(`ID #${x.id} · ${x.created_by}`)] },
              { t: "權限", f: (x) => h("div", { class: "chips" }, (x.scopes || []).map((sc) => pill(sc))) },
              { t: "安全模式", f: (x) => (x.safe_mode ? pill("強制草稿", "ok") : pill("允許直接發送", "warn")) },
              { t: "狀態", f: (x) => (x.revoked_at ? pill("已撤銷", "bad") : x.expires_at <= Date.now() ? pill("已過期", "warn") : pill("有效", "ok")) },
              { t: "最後使用", f: (x) => (x.last_used_at ? ago(x.last_used_at) : "從未") },
              {
                t: "",
                act: true,
                f: (x) =>
                  x.revoked_at
                    ? null
                    : btn(
                        "撤銷",
                        async () => {
                          if (!(await confirmBox("撤銷 MCP Token？", `撤銷後「${x.label}」將立即失效。`, { ok: "撤銷", danger: true }))) return;
                          await act(`/tickets/mcp/tokens/${x.id}/revoke`, { body: {} });
                          toast("已撤銷 Token");
                          ctx.reload();
                        },
                        { sm: true, tone: "danger" }
                      ),
              },
            ],
            tokensRes.items || [],
            { emptyText: "尚未建立 MCP Token" }
          ),
          {
            flush: true,
            actions: btn("建立 Token", createTokenDialog, { sm: true, tone: "primary" }),
          }
        )
      : banner("warn", "僅擁有者可管理 MCP Token 與全域 AI 開關。");

    const auditCard = can("operator")
      ? card(
          "近期客服稽核紀錄（不可竄改）",
          table(
            [
              { t: "時間", f: (a) => time(a.created_at) },
              { t: "操作者", f: (a) => [a.actor_id, sub(a.actor_type)] },
              { t: "動作", f: (a) => h("span", { class: "mono" }, a.action) },
              {
                t: "結果",
                f: (a) =>
                  pill(
                    a.outcome,
                    a.outcome === "ok"
                      ? "ok"
                      : a.outcome.startsWith("demoted")
                        ? "warn"
                        : "bad"
                  ),
              },
              { t: "風險標記", f: (a) => (a.risk_flags?.length ? a.risk_flags.join(", ") : "—") },
            ],
            auditRes.items || [],
            { emptyText: "尚無稽核紀錄" }
          ),
          { flush: true }
        )
      : null;

    return [settingsCard, tokenCard, auditCard];
  }

  await tabView(ctx, [["inbox", "工單信箱"], ["mcp", "MCP 與設定"]], (t) =>
    t === "mcp" ? mcpTab() : inbox()
  );
}

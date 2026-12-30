/**
 * CacheDeep Customer Console — v6 Ticket-Chat Support Module (/console/#support).
 * Strict XSS safety: zero innerHTML on user/server strings (pure DOM + textContent).
 * Dual-theme Obsidian / Warm-Paper + Coral using existing v6 CSS custom properties.
 * Visible-tab adaptive unread polling (45s).
 */

const SUPPORT_API = "/api/support";
const UNREAD_POLL_MS = 45_000;

const SECRET_WARN_RE =
  /\b(sk-[A-Za-z0-9_-]{12,}|nap_[A-Za-z0-9_-]{12,}|cdmcp_[A-Za-z0-9_-]{12,}|whsec_[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/;

const LABELS = {
  "zh-Hant": {
    title: "客服工單",
    slaFallback: "通常 4–12 小時內回覆（UTC+8 09:00–23:00）；儲值異常優先處理。",
    privacy: "切勿貼上完整 API Key；系統會自動遮罩疑似金鑰字串。急件可電郵 CacheDeep@outlook.com。",
    newBtn: "建立工單",
    emptyList: "目前尚無工單紀錄。",
    selectHint: "請選擇左側工單，或建立新工單開始對話。",
    subject: "主旨",
    category: "問題分類",
    model: "相關模型（選填）",
    orderId: "訂單編號（選填）",
    message: "問題描述",
    send: "送出訊息",
    create: "送出新工單",
    closeTicket: "標記為已解決",
    secretWarn: "偵測到疑似 API Key 或憑證字串，送出後系統會自動遮罩保護您的帳號安全。",
    attach: "附加檔案（PNG/JPG/WEBP/TXT，≤5MB）",
    placeholder: "輸入訊息…",
    cats: {
      billing: "儲值 / 帳單",
      api_error: "API / 模型錯誤",
      auth_key: "金鑰 / 登入",
      feature: "功能建議",
      account: "帳號異常",
      other: "其他",
    },
    status: {
      open: "處理中",
      waiting_admin: "等待回覆",
      waiting_customer: "待您回覆",
      resolved: "已解決",
      closed: "已關閉",
    },
  },
  "zh-Hans": {
    title: "客服工单",
    slaFallback: "通常 4–12 小时内回复（北京时间 09:00–23:00）；充值异常优先处理。",
    privacy: "切勿粘贴完整 API Key；系统会自动遮罩疑似密钥字符串。急件可电邮 CacheDeep@outlook.com。",
    newBtn: "创建工单",
    emptyList: "当前暂无工单记录。",
    selectHint: "请选择左侧工单，或创建新工单开始对话。",
    subject: "主题",
    category: "问题分类",
    model: "相关模型（选填）",
    orderId: "订单编号（选填）",
    message: "问题描述",
    send: "发送消息",
    create: "提交新工单",
    closeTicket: "标记为已解决",
    secretWarn: "检测到疑似 API Key 或凭据字符串，提交后系统将自动遮罩保护您的账号安全。",
    attach: "附加文件（PNG/JPG/WEBP/TXT，≤5MB）",
    placeholder: "输入消息…",
    cats: {
      billing: "充值 / 账单",
      api_error: "API / 模型错误",
      auth_key: "密钥 / 登录",
      feature: "功能建议",
      account: "账号异常",
      other: "其他",
    },
    status: {
      open: "处理中",
      waiting_admin: "等待回复",
      waiting_customer: "待您回复",
      resolved: "已解决",
      closed: "已关闭",
    },
  },
  en: {
    title: "Support Tickets",
    slaFallback: "Typical reply within 4–12 hours (09:00–23:00 UTC+8). Billing issues are prioritized.",
    privacy: "Never paste a full API key — detected credentials are redacted automatically. Urgent: CacheDeep@outlook.com.",
    newBtn: "New Ticket",
    emptyList: "No support tickets yet.",
    selectHint: "Select a ticket or create a new one to start chatting.",
    subject: "Subject",
    category: "Category",
    model: "Model (optional)",
    orderId: "Order ID (optional)",
    message: "Message",
    send: "Send",
    create: "Create Ticket",
    closeTicket: "Mark Resolved",
    secretWarn: "Possible API key or credential detected. It will be automatically redacted upon submission.",
    attach: "Attach file (PNG/JPG/WEBP/TXT, ≤5MB)",
    placeholder: "Write a message…",
    cats: {
      billing: "Billing / Top-up",
      api_error: "API / Model Error",
      auth_key: "Key / Auth",
      feature: "Feature Request",
      account: "Account",
      other: "Other",
    },
    status: {
      open: "Open",
      waiting_admin: "Waiting on Support",
      waiting_customer: "Waiting on You",
      resolved: "Resolved",
      closed: "Closed",
    },
  },
};

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") Object.assign(node.style, v);
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "value") node.value = v;
    else if (k === "disabled") node.disabled = Boolean(v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

async function supportFetch(path, init = {}) {
  const res = await fetch(`${SUPPORT_API}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `support_${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error("file_read_failed"));
    r.readAsDataURL(file);
  });
}

function fmtTime(ms) {
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

/**
 * Mount the Ticket-Chat panel inside a container element.
 * @param {HTMLElement} root
 * @param {{ lang?: () => string, onUnreadChange?: (count: number) => void, initialTicketId?: string }} [opts]
 */
export function mountSupportPanel(root, opts = {}) {
  const getLang = opts.lang || (() => "zh-Hant");
  const onUnread = opts.onUnreadChange || (() => {});
  let state = {
    meta: null,
    tickets: [],
    selected: opts.initialTicketId || "",
    thread: null,
    creating: false,
    error: "",
  };
  let pollTimer = null;
  let disposed = false;

  const L = () => LABELS[getLang()] || LABELS["zh-Hant"];

  async function refreshUnread() {
    if (disposed || document.visibilityState !== "visible") return;
    try {
      const r = await supportFetch("/unread");
      onUnread(Number(r?.unreadCount || 0));
    } catch {
      /* ignore transient */
    }
  }

  async function loadListAndThread(preserveDraft = true) {
    try {
      if (!state.meta) {
        state.meta = await supportFetch("/meta").catch(() => null);
      }
      const list = await supportFetch("/tickets");
      state.tickets = Array.isArray(list?.items) ? list.items : [];
      if (!state.creating) {
        const target = state.selected || state.tickets[0]?.public_id || "";
        if (target) {
          state.selected = target;
          const th = await supportFetch(`/tickets/${encodeURIComponent(target)}`).catch(() => null);
          state.thread = th;
          if (th?.ticket?.unread_count > 0) {
            await supportFetch(`/tickets/${encodeURIComponent(target)}/read`, { method: "POST" }).catch(() => {});
            th.ticket.unread_count = 0;
          }
        } else {
          state.thread = null;
        }
      }
      state.error = "";
    } catch (e) {
      state.error = e.status === 401 ? "請先登入控制台以使用工單客服。" : String(e.message || "load_failed");
    }
    if (!disposed) render(preserveDraft);
    refreshUnread();
  }

  function render() {
    const l = L();
    const slaText = state.meta?.sla?.[getLang()] || l.slaFallback;
    root.replaceChildren();

    const header = el(
      "div",
      {
        style: {
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: "12px",
          flexWrap: "wrap",
          paddingBottom: "14px",
          borderBottom: "1px solid var(--line)",
        },
      },
      el(
        "div",
        {},
        el("h2", { style: { fontFamily: "var(--font-display)", fontSize: "20px", fontWeight: "700" } }, l.title),
        el("p", { style: { color: "var(--ink-2)", fontSize: "13px", marginTop: "4px" } }, slaText),
        el("p", { style: { color: "var(--ink-3)", fontSize: "12px", marginTop: "2px" } }, l.privacy)
      ),
      el(
        "button",
        {
          type: "button",
          style: {
            background: "var(--accent)",
            color: "var(--on-accent)",
            border: "0",
            borderRadius: "var(--r-ctrl, 0px)",
            padding: "9px 16px",
            fontFamily: "var(--font-mono)",
            fontSize: "12px",
            cursor: "pointer",
          },
          onclick: () => {
            state.creating = true;
            state.thread = null;
            render();
          },
        },
        l.newBtn
      )
    );

    const errBox = state.error
      ? el(
          "div",
          {
            role: "alert",
            style: {
              marginTop: "12px",
              padding: "10px 12px",
              border: "1px solid var(--down)",
              background: "var(--down-soft)",
              fontSize: "13px",
            },
          },
          state.error
        )
      : null;

    const listPane = el(
      "div",
      {
        style: {
          border: "1px solid var(--line)",
          background: "var(--bg-panel)",
          minHeight: "240px",
        },
      },
      state.tickets.length
        ? state.tickets.map((t) => {
            const active = !state.creating && state.selected === t.public_id;
            return el(
              "button",
              {
                type: "button",
                style: {
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  padding: "12px 14px",
                  border: "0",
                  borderBottom: "1px solid var(--line)",
                  background: active ? "var(--accent-soft)" : "transparent",
                  cursor: "pointer",
                },
                onclick: async () => {
                  state.creating = false;
                  state.selected = t.public_id;
                  await loadListAndThread();
                },
              },
              el(
                "div",
                { style: { display: "flex", justifyContent: "space-between", fontSize: "11px", fontFamily: "var(--font-mono)", color: "var(--ink-3)" } },
                el("span", {}, t.public_id),
                t.unread_count > 0
                  ? el("span", { style: { color: "var(--accent)", fontWeight: "700" } }, `● ${t.unread_count}`)
                  : el("span", {}, fmtTime(t.last_message_at))
              ),
              el("div", { style: { fontWeight: "600", fontSize: "13px", marginTop: "4px", color: "var(--ink)" } }, t.subject),
              el("div", { style: { fontSize: "12px", color: "var(--ink-2)", marginTop: "3px" } }, l.status[t.status] || t.status)
            );
          })
        : el("div", { style: { padding: "20px", fontSize: "13px", color: "var(--ink-3)" } }, l.emptyList)
    );

    const rightPane = state.creating ? buildCreateForm(l) : buildThreadView(l);

    const grid = el(
      "div",
      {
        style: {
          display: "grid",
          gridTemplateColumns: "minmax(240px, 310px) minmax(0, 1fr)",
          gap: "16px",
          marginTop: "16px",
          alignItems: "start",
        },
      },
      listPane,
      rightPane
    );

    root.append(header, ...(errBox ? [errBox] : []), grid);
  }

  function buildCreateForm(l) {
    const subInput = el("input", {
      type: "text",
      maxlength: "140",
      required: true,
      style: { width: "100%", padding: "8px 10px", background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "var(--r-ctrl, 0px)" },
    });
    const catSel = el(
      "select",
      { style: { width: "100%", padding: "8px 10px", background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "var(--r-ctrl, 0px)" } },
      Object.entries(l.cats).map(([k, label]) => el("option", { value: k }, label))
    );
    const modelSel = el(
      "select",
      { style: { width: "100%", padding: "8px 10px", background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "var(--r-ctrl, 0px)" } },
      el("option", { value: "" }, "—"),
      el("option", { value: "deepseek-v4.1-flash" }, "deepseek-v4.1-flash"),
      el("option", { value: "kimi-k3.2-flash" }, "kimi-k3.2-flash")
    );
    const orderInput = el("input", {
      type: "text",
      maxlength: "64",
      placeholder: "ord_...",
      style: { width: "100%", padding: "8px 10px", background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "var(--r-ctrl, 0px)", fontFamily: "var(--font-mono)" },
    });
    const secretWarn = el("div", {
      hidden: true,
      style: { padding: "8px 10px", border: "1px solid var(--warn)", background: "var(--warn-soft)", fontSize: "12px", marginTop: "8px" },
    }, l.secretWarn);
    const bodyTa = el("textarea", {
      rows: "5",
      maxlength: "4000",
      required: true,
      oninput: () => {
        secretWarn.hidden = !SECRET_WARN_RE.test(bodyTa.value);
      },
      style: { width: "100%", padding: "8px 10px", background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "var(--r-ctrl, 0px)" },
    });
    const fileInput = el("input", {
      type: "file",
      accept: "image/png,image/jpeg,image/webp,text/plain",
      multiple: true,
      style: { fontSize: "12px" },
    });

    const form = el(
      "form",
      {
        style: { border: "1px solid var(--line)", background: "var(--bg-panel)", padding: "16px", display: "grid", gap: "12px" },
        onsubmit: async (e) => {
          e.preventDefault();
          const btnEl = form.querySelector("button[type=submit]");
          if (btnEl) btnEl.disabled = true;
          try {
            const context = {};
            if (modelSel.value) context.model = modelSel.value;
            if (orderInput.value.trim()) context.order_id = orderInput.value.trim();
            const res = await supportFetch("/tickets", {
              method: "POST",
              body: JSON.stringify({
                subject: subInput.value.trim(),
                category: catSel.value,
                body_text: bodyTa.value.trim(),
                client_msg_id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                context,
              }),
            });
            const files = [...(fileInput.files || [])].slice(0, 3);
            for (const f of files) {
              if (f.size > 5 * 1024 * 1024) continue;
              const b64 = await readFileAsBase64(f);
              await supportFetch(`/tickets/${encodeURIComponent(res.ticket.public_id)}/attachments`, {
                method: "POST",
                body: JSON.stringify({
                  message_id: res.message.id,
                  filename: f.name,
                  mime_type: f.type || "text/plain",
                  content_base64: b64,
                }),
              }).catch(() => {});
            }
            state.creating = false;
            state.selected = res.ticket.public_id;
            await loadListAndThread();
          } catch (err) {
            state.error = err.message;
            render();
          } finally {
            if (btnEl) btnEl.disabled = false;
          }
        },
      },
      el("label", { style: { display: "grid", gap: "4px", fontSize: "12px" } }, l.subject, subInput),
      el(
        "div",
        { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "10px" } },
        el("label", { style: { display: "grid", gap: "4px", fontSize: "12px" } }, l.category, catSel),
        el("label", { style: { display: "grid", gap: "4px", fontSize: "12px" } }, l.model, modelSel),
        el("label", { style: { display: "grid", gap: "4px", fontSize: "12px" } }, l.orderId, orderInput)
      ),
      el("label", { style: { display: "grid", gap: "4px", fontSize: "12px" } }, l.message, bodyTa, secretWarn),
      el("label", { style: { display: "grid", gap: "4px", fontSize: "12px", color: "var(--ink-2)" } }, l.attach, fileInput),
      el(
        "div",
        { style: { display: "flex", justifyContent: "flex-end", gap: "8px" } },
        el(
          "button",
          {
            type: "submit",
            style: {
              background: "var(--accent)",
              color: "var(--on-accent)",
              border: "0",
              borderRadius: "var(--r-ctrl, 0px)",
              padding: "9px 18px",
              fontFamily: "var(--font-mono)",
              fontSize: "12px",
              cursor: "pointer",
            },
          },
          l.create
        )
      )
    );
    return form;
  }

  function buildThreadView(l) {
    if (!state.thread?.ticket) {
      return el(
        "div",
        { style: { border: "1px solid var(--line)", background: "var(--bg-panel)", padding: "24px", color: "var(--ink-3)", fontSize: "13px" } },
        l.selectHint
      );
    }
    const t = state.thread.ticket;
    const secretWarn = el("div", {
      hidden: true,
      style: { padding: "8px 10px", border: "1px solid var(--warn)", background: "var(--warn-soft)", fontSize: "12px", marginTop: "6px" },
    }, l.secretWarn);
    const replyTa = el("textarea", {
      rows: "3",
      maxlength: "4000",
      placeholder: l.placeholder,
      oninput: () => {
        secretWarn.hidden = !SECRET_WARN_RE.test(replyTa.value);
      },
      style: { width: "100%", padding: "8px 10px", background: "var(--bg)", border: "1px solid var(--line)", borderRadius: "var(--r-ctrl, 0px)" },
    });

    const msgList = el(
      "div",
      { style: { display: "grid", gap: "10px", margin: "14px 0" } },
      (state.thread.messages || []).map((m) => {
        const mine = m.sender_type === "customer";
        return el(
          "div",
          {
            style: {
              padding: "10px 12px",
              border: mine ? "1px solid var(--accent-border)" : "1px solid var(--line)",
              background: mine ? "var(--accent-soft)" : "var(--bg)",
            },
          },
          el(
            "div",
            { style: { display: "flex", justifyContent: "space-between", fontSize: "11px", fontFamily: "var(--font-mono)", color: "var(--ink-3)", marginBottom: "6px" } },
            el("span", {}, m.sender_display),
            el("span", {}, fmtTime(m.created_at))
          ),
          el("div", { style: { whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: "13px", color: "var(--ink)" } }, m.body_text),
          m.attachments?.length
            ? el(
                "div",
                { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "8px" } },
                m.attachments.map((a) =>
                  el(
                    "a",
                    {
                      href: `${SUPPORT_API}/attachments/${a.id}`,
                      download: a.original_name,
                      style: { fontSize: "12px", fontFamily: "var(--font-mono)", color: "var(--accent)", textDecoration: "underline" },
                    },
                    `📎 ${a.original_name}`
                  )
                )
              )
            : null
        );
      })
    );

    const compose = el(
      "form",
      {
        style: { display: "grid", gap: "8px" },
        onsubmit: async (e) => {
          e.preventDefault();
          const text = replyTa.value.trim();
          if (!text) return;
          try {
            await supportFetch(`/tickets/${encodeURIComponent(t.public_id)}/messages`, {
              method: "POST",
              body: JSON.stringify({
                body_text: text,
                client_msg_id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
              }),
            });
            replyTa.value = "";
            await loadListAndThread();
          } catch (err) {
            state.error = err.message;
            render();
          }
        },
      },
      replyTa,
      secretWarn,
      el(
        "div",
        { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } },
        t.status !== "closed"
          ? el(
              "button",
              {
                type: "button",
                style: {
                  background: "transparent",
                  color: "var(--ink-2)",
                  border: "1px solid var(--line)",
                  borderRadius: "var(--r-ctrl, 0px)",
                  padding: "7px 12px",
                  fontSize: "12px",
                  cursor: "pointer",
                },
                onclick: async () => {
                  await supportFetch(`/tickets/${encodeURIComponent(t.public_id)}/close`, { method: "POST" });
                  await loadListAndThread();
                },
              },
              l.closeTicket
            )
          : el("span"),
        el(
          "button",
          {
            type: "submit",
            style: {
              background: "var(--accent)",
              color: "var(--on-accent)",
              border: "0",
              borderRadius: "var(--r-ctrl, 0px)",
              padding: "8px 16px",
              fontFamily: "var(--font-mono)",
              fontSize: "12px",
              cursor: "pointer",
            },
          },
          l.send
        )
      )
    );

    return el(
      "div",
      { style: { border: "1px solid var(--line)", background: "var(--bg-panel)", padding: "16px" } },
      el(
        "div",
        { style: { display: "flex", justifyContent: "space-between", borderBottom: "1px solid var(--line)", paddingBottom: "10px", gap: "8px", flexWrap: "wrap" } },
        el(
          "div",
          {},
          el("div", { style: { fontFamily: "var(--font-mono)", fontSize: "11px", color: "var(--ink-3)" } }, t.public_id),
          el("div", { style: { fontWeight: "700", fontSize: "15px", marginTop: "2px" } }, t.subject)
        ),
        el("span", { style: { fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--accent)" } }, l.status[t.status] || t.status)
      ),
      msgList,
      compose
    );
  }

  const onVis = () => {
    if (document.visibilityState === "visible") refreshUnread();
  };
  document.addEventListener("visibilitychange", onVis);
  pollTimer = setInterval(refreshUnread, UNREAD_POLL_MS);
  loadListAndThread();

  return {
    refresh: loadListAndThread,
    destroy() {
      disposed = true;
      clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVis);
    },
  };
}

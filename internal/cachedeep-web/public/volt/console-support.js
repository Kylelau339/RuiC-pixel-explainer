/**
 * CacheDeep Customer Console — ticket-chat support (/console/#support).
 * XSS: user/server strings go through textContent / DOM nodes only (no innerHTML).
 * Visible-tab polling refreshes unread + the open thread without wiping drafts.
 */

import { onLangChange } from "./i18n.js?v=v7-08c";
import { pulseFeedback, prefersReducedMotion } from "./console-account-motion.js?v=acct-motion-02";

const SUPPORT_API = "/api/support";
const UNREAD_POLL_MS = 45_000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 3;
const ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "text/plain"]);

const SECRET_WARN_RE =
  /\b(sk-[A-Za-z0-9_-]{12,}|nap_[A-Za-z0-9_-]{12,}|cdmcp_[A-Za-z0-9_-]{12,}|whsec_[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/;

const LABELS = {
  "zh-Hant": {
    slaFallback: "通常 4–12 小時內回覆（UTC+8 09:00–23:00）；儲值異常優先處理。",
    privacy: "切勿貼上完整 API Key；系統會自動遮罩疑似金鑰字串。急件可電郵 CacheDeep@outlook.com。",
    newBtn: "建立工單",
    firstBtn: "建立第一張工單",
    emptyList: "目前尚無工單紀錄。遇到金鑰、計費或延遲問題，可直接在此追蹤回覆。",
    emptyFilter: "這個篩選條件下沒有工單。",
    selectHint: "請選擇左側工單，或建立新工單開始對話。",
    loading: "正在載入工單…",
    threadLoading: "正在載入對話…",
    emptyThread: "這張工單還沒有可顯示的訊息。",
    retry: "重試",
    back: "返回列表",
    subject: "主旨",
    category: "問題分類",
    model: "相關模型（選填）",
    orderId: "訂單編號（選填）",
    message: "問題描述",
    send: "送出訊息",
    sending: "送出中…",
    create: "送出新工單",
    cancel: "取消",
    closeTicket: "標記為已解決",
    closeConfirm: "確定將這張工單標為已解決？之後仍可回覆以重新開啟。",
    confirmClose: "確認解決",
    keepOpen: "繼續處理",
    closedHint: "這張工單已結束。若問題仍在，送出回覆即可重新開啟。",
    resolvedHint: "客服已將此工單標為已解決。若仍需協助，請繼續回覆。",
    secretWarn: "偵測到疑似 API Key 或憑證字串，送出後系統會自動遮罩保護您的帳號安全。",
    attach: "附加檔案（PNG／JPG／WEBP／TXT，最多 3 個，每個 ≤5MB）",
    placeholder: "輸入回覆…  Ctrl / ⌘ + Enter 送出",
    charCount: (n, max) => `${n} / ${max}`,
    unread: (n) => `${n} 則未讀`,
    filterAll: "全部",
    filterOpen: "進行中",
    filterWait: "待您回覆",
    filterDone: "已結束",
    loginTitle: "請先登入控制台",
    loginBody: "登入後即可查看工單、送出訊息並追蹤客服回覆。",
    attachFail: "工單已建立，但部分附件未能上傳。可在對話中再試一次。",
    fileTooBig: "檔案超過 5MB，請改傳較小的檔案。",
    fileType: "僅接受 PNG、JPG、WEBP 或 TXT。",
    fileTooMany: "每則訊息最多 3 個附件。",
    needFields: "請填寫主旨與問題描述（至少 2 個字）。",
    needReply: "請輸入回覆內容。",
    sendHint: "送出後客服會在此對話回覆。",
    contextModel: "模型",
    contextOrder: "訂單",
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
    errors: {
      auth_required: "請先登入控制台以使用工單客服。",
      load_failed: "工單載入失敗，請稍後重試。",
      thread_failed: "對話載入失敗，請重試或改選其他工單。",
      network: "網絡連線失敗，請檢查後重試。",
      rate_limited: "送出過於頻繁，請稍候再試。",
      too_many_open_tickets: "進行中的工單已達上限，請先等待現有工單處理完畢。",
      subject_and_body_required: "請填寫主旨與問題描述（至少 2 個字）。",
      body_required: "請輸入回覆內容。",
      not_found: "找不到這張工單。",
      message_not_found: "找不到對應訊息，附件未能上傳。",
      max_attachments_reached: "這則訊息的附件已達上限。",
      payload_too_large: "內容過大，請縮短訊息或改傳較小附件。",
      storage_quota_exceeded: "附件空間已滿，請稍後再試或改以電郵聯絡。",
      invalid_json: "送出格式有誤，請重新整理後再試。",
      file_read_failed: "無法讀取附件，請改選其他檔案。",
    },
  },
  "zh-Hans": {
    slaFallback: "通常 4–12 小时内回复（北京时间 09:00–23:00）；充值异常优先处理。",
    privacy: "切勿粘贴完整 API Key；系统会自动遮罩疑似密钥字符串。急件可电邮 CacheDeep@outlook.com。",
    newBtn: "创建工单",
    firstBtn: "创建第一张工单",
    emptyList: "当前暂无工单记录。遇到密钥、计费或延迟问题，可直接在此追踪回复。",
    emptyFilter: "这个筛选条件下没有工单。",
    selectHint: "请选择左侧工单，或创建新工单开始对话。",
    loading: "正在加载工单…",
    threadLoading: "正在加载对话…",
    emptyThread: "这张工单还没有可显示的消息。",
    retry: "重试",
    back: "返回列表",
    subject: "主题",
    category: "问题分类",
    model: "相关模型（选填）",
    orderId: "订单编号（选填）",
    message: "问题描述",
    send: "发送消息",
    sending: "发送中…",
    create: "提交新工单",
    cancel: "取消",
    closeTicket: "标记为已解决",
    closeConfirm: "确定将这张工单标为已解决？之后仍可回复以重新打开。",
    confirmClose: "确认解决",
    keepOpen: "继续处理",
    closedHint: "这张工单已结束。若问题仍在，发送回复即可重新打开。",
    resolvedHint: "客服已将此工单标为已解决。若仍需协助，请继续回复。",
    secretWarn: "检测到疑似 API Key 或凭据字符串，提交后系统将自动遮罩保护您的账号安全。",
    attach: "附加文件（PNG／JPG／WEBP／TXT，最多 3 个，每个 ≤5MB）",
    placeholder: "输入回复…  Ctrl / ⌘ + Enter 发送",
    charCount: (n, max) => `${n} / ${max}`,
    unread: (n) => `${n} 条未读`,
    filterAll: "全部",
    filterOpen: "进行中",
    filterWait: "待您回复",
    filterDone: "已结束",
    loginTitle: "请先登录控制台",
    loginBody: "登录后即可查看工单、发送消息并追踪客服回复。",
    attachFail: "工单已创建，但部分附件未能上传。可在对话中再试一次。",
    fileTooBig: "文件超过 5MB，请改传较小的文件。",
    fileType: "仅接受 PNG、JPG、WEBP 或 TXT。",
    fileTooMany: "每条消息最多 3 个附件。",
    needFields: "请填写主题与问题描述（至少 2 个字）。",
    needReply: "请输入回复内容。",
    sendHint: "发送后客服会在此对话回复。",
    contextModel: "模型",
    contextOrder: "订单",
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
    errors: {
      auth_required: "请先登录控制台以使用工单客服。",
      load_failed: "工单加载失败，请稍后重试。",
      thread_failed: "对话加载失败，请重试或改选其他工单。",
      network: "网络连接失败，请检查后重试。",
      rate_limited: "发送过于频繁，请稍候再试。",
      too_many_open_tickets: "进行中的工单已达上限，请先等待现有工单处理完毕。",
      subject_and_body_required: "请填写主题与问题描述（至少 2 个字）。",
      body_required: "请输入回复内容。",
      not_found: "找不到这张工单。",
      message_not_found: "找不到对应消息，附件未能上传。",
      max_attachments_reached: "这条消息的附件已达上限。",
      payload_too_large: "内容过大，请缩短消息或改传较小附件。",
      storage_quota_exceeded: "附件空间已满，请稍后重试或改以电邮联系。",
      invalid_json: "提交格式有误，请刷新后再试。",
      file_read_failed: "无法读取附件，请改选其他文件。",
    },
  },
  en: {
    slaFallback: "Typical reply within 4–12 hours (09:00–23:00 UTC+8). Billing issues are prioritized.",
    privacy: "Never paste a full API key — detected credentials are redacted automatically. Urgent: CacheDeep@outlook.com.",
    newBtn: "New ticket",
    firstBtn: "Create your first ticket",
    emptyList: "No support tickets yet. Report key, billing, or latency issues here and track replies.",
    emptyFilter: "No tickets match this filter.",
    selectHint: "Select a ticket on the left, or create a new one to start chatting.",
    loading: "Loading tickets…",
    threadLoading: "Loading conversation…",
    emptyThread: "This ticket has no visible messages yet.",
    retry: "Retry",
    back: "Back to list",
    subject: "Subject",
    category: "Category",
    model: "Model (optional)",
    orderId: "Order ID (optional)",
    message: "Message",
    send: "Send message",
    sending: "Sending…",
    create: "Create ticket",
    cancel: "Cancel",
    closeTicket: "Mark resolved",
    closeConfirm: "Mark this ticket as resolved? You can still reply later to reopen it.",
    confirmClose: "Confirm",
    keepOpen: "Keep open",
    closedHint: "This ticket is closed. Send a reply to reopen it if you still need help.",
    resolvedHint: "Support marked this ticket resolved. Reply if you still need help.",
    secretWarn: "Possible API key or credential detected. It will be automatically redacted upon submission.",
    attach: "Attach files (PNG / JPG / WEBP / TXT, up to 3, each ≤5MB)",
    placeholder: "Write a reply…  Ctrl / ⌘ + Enter to send",
    charCount: (n, max) => `${n} / ${max}`,
    unread: (n) => `${n} unread`,
    filterAll: "All",
    filterOpen: "Open",
    filterWait: "Needs you",
    filterDone: "Done",
    loginTitle: "Sign in to the console",
    loginBody: "After signing in you can view tickets, send messages, and track support replies.",
    attachFail: "The ticket was created, but some attachments failed to upload. You can retry from the conversation.",
    fileTooBig: "That file is over 5MB. Please choose a smaller file.",
    fileType: "Only PNG, JPG, WEBP, or TXT files are accepted.",
    fileTooMany: "Each message can include at most 3 attachments.",
    needFields: "Please enter a subject and a message of at least 2 characters.",
    needReply: "Please enter a reply.",
    sendHint: "Support will reply in this conversation.",
    contextModel: "Model",
    contextOrder: "Order",
    cats: {
      billing: "Billing / Top-up",
      api_error: "API / Model error",
      auth_key: "Key / Auth",
      feature: "Feature request",
      account: "Account",
      other: "Other",
    },
    status: {
      open: "Open",
      waiting_admin: "Waiting on support",
      waiting_customer: "Waiting on you",
      resolved: "Resolved",
      closed: "Closed",
    },
    errors: {
      auth_required: "Please sign in to the console to use support tickets.",
      load_failed: "Could not load tickets. Please try again.",
      thread_failed: "Could not load this conversation. Retry or pick another ticket.",
      network: "Network error. Check your connection and try again.",
      rate_limited: "Too many requests. Please wait and try again.",
      too_many_open_tickets: "You already have the maximum number of open tickets.",
      subject_and_body_required: "Please enter a subject and a message of at least 2 characters.",
      body_required: "Please enter a reply.",
      not_found: "That ticket could not be found.",
      message_not_found: "The related message was not found, so the attachment was not uploaded.",
      max_attachments_reached: "This message already has the maximum number of attachments.",
      payload_too_large: "The payload is too large. Shorten the message or use a smaller file.",
      storage_quota_exceeded: "Attachment storage is full. Try later or email support.",
      invalid_json: "The request could not be read. Refresh and try again.",
      file_read_failed: "Could not read that attachment. Please choose another file.",
    },
  },
};

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") Object.assign(node.style, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "value") node.value = v;
    else if (k === "disabled" || k === "hidden" || k === "required" || k === "multiple") node[k] = Boolean(v);
    else if (k === "checked") node.checked = Boolean(v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function friendlyError(err, l) {
  if (!err) return l.errors.load_failed;
  if (err.status === 401 || err.message === "auth_required") return l.errors.auth_required;
  if (err.status === 0 || err.message === "Failed to fetch" || err.name === "TypeError") return l.errors.network;
  const code = String(err.message || "");
  if (l.errors[code]) {
    if (code === "rate_limited" && err.retryAfterSec) {
      return `${l.errors.rate_limited} (${err.retryAfterSec}s)`;
    }
    return l.errors[code];
  }
  if (err.status === 429) return l.errors.rate_limited;
  return l.errors.load_failed;
}

async function supportFetch(path, init = {}) {
  let res;
  try {
    res = await fetch(`${SUPPORT_API}${path}`, {
      credentials: "include",
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      },
    });
  } catch (e) {
    const err = new Error("network");
    err.status = 0;
    err.cause = e;
    throw err;
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || (res.status === 401 ? "auth_required" : `support_${res.status}`));
    err.status = res.status;
    err.retryAfterSec = Number(data?.retryAfterSec || 0) || 0;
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

function fmtTime(ms, lang) {
  try {
    return new Date(ms).toLocaleString(lang || undefined, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

function mimeOf(file) {
  if (file?.type && ALLOWED_MIMES.has(file.type)) return file.type;
  const name = String(file?.name || "").toLowerCase();
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".txt")) return "text/plain";
  return file?.type || "";
}

function validateFiles(fileList, l) {
  const files = [...(fileList || [])];
  if (files.length > MAX_FILES) return { ok: false, error: l.fileTooMany, files: [] };
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) return { ok: false, error: l.fileTooBig, files: [] };
    if (!ALLOWED_MIMES.has(mimeOf(f))) return { ok: false, error: l.fileType, files: [] };
  }
  return { ok: true, files };
}

function newClientId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function isDoneStatus(status) {
  return status === "closed" || status === "resolved";
}

function matchesFilter(ticket, filter) {
  if (filter === "open") return !isDoneStatus(ticket.status);
  if (filter === "wait") return ticket.status === "waiting_customer";
  if (filter === "done") return isDoneStatus(ticket.status);
  return true;
}

/**
 * Mount the Ticket-Chat panel inside a container element.
 * @param {HTMLElement} root
 * @param {{ lang?: () => string, onUnreadChange?: (count: number) => void, initialTicketId?: string }} [opts]
 */
export function mountSupportPanel(root, opts = {}) {
  const getLang = opts.lang || (() => "zh-Hant");
  const onUnread = opts.onUnreadChange || (() => {});
  const state = {
    meta: null,
    tickets: [],
    selected: opts.initialTicketId || "",
    thread: null,
    creating: false,
    error: "",
    notice: "",
    loading: true,
    threadLoading: false,
    authRequired: false,
    sending: false,
    filter: "all",
    confirmClose: false,
    mobileThread: Boolean(opts.initialTicketId),
    createDraft: { subject: "", category: "billing", model: "", orderId: "", body: "" },
    replyDrafts: {},
  };
  let pollTimer = null;
  let disposed = false;
  let loadSeq = 0;
  let skipDraftCapture = false;
  let paintedOnce = false;
  let lastMsgCount = 0;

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

  function captureDrafts() {
    const form = root.querySelector("[data-sup-create]");
    if (form) {
      state.createDraft = {
        subject: form.querySelector("[name=subject]")?.value || "",
        category: form.querySelector("[name=category]")?.value || "billing",
        model: form.querySelector("[name=model]")?.value || "",
        orderId: form.querySelector("[name=order]")?.value || "",
        body: form.querySelector("[name=body]")?.value || "",
      };
    }
    const reply = root.querySelector("[data-sup-reply]");
    if (reply && state.selected) {
      state.replyDrafts[state.selected] = reply.value || "";
    }
  }

  async function loadListAndThread({ preserveDraft = true, silent = false } = {}) {
    if (preserveDraft) captureDrafts();
    const seq = ++loadSeq;
    if (!silent) {
      state.loading = !state.tickets.length && !state.creating;
      if (!state.creating && state.selected) state.threadLoading = !state.thread;
      render();
    }
    try {
      if (!state.meta) {
        state.meta = await supportFetch("/meta").catch(() => null);
      }
      const list = await supportFetch("/tickets");
      if (seq !== loadSeq || disposed) return;
      state.tickets = Array.isArray(list?.items) ? list.items : [];
      state.authRequired = false;
      if (!state.creating) {
        const stillThere = state.tickets.some((t) => t.public_id === state.selected);
        const target = stillThere ? state.selected : state.tickets[0]?.public_id || "";
        if (target) {
          state.selected = target;
          try {
            const th = await supportFetch(`/tickets/${encodeURIComponent(target)}`);
            if (seq !== loadSeq || disposed) return;
            state.thread = th;
            if (th?.ticket?.unread_count > 0) {
              await supportFetch(`/tickets/${encodeURIComponent(target)}/read`, { method: "POST" }).catch(() => {});
              th.ticket.unread_count = 0;
              const row = state.tickets.find((t) => t.public_id === target);
              if (row) row.unread_count = 0;
            }
          } catch (threadErr) {
            if (seq !== loadSeq || disposed) return;
            state.thread = null;
            state.error = friendlyError(threadErr, L());
          }
        } else {
          state.selected = "";
          state.thread = null;
        }
      }
      if (state.thread || state.creating || !state.selected) state.error = "";
    } catch (e) {
      if (seq !== loadSeq || disposed) return;
      state.authRequired = e.status === 401 || e.message === "auth_required";
      state.error = friendlyError(e, L());
      if (state.authRequired) {
        state.tickets = [];
        state.thread = null;
      }
    }
    state.loading = false;
    state.threadLoading = false;
    if (!disposed) render();
    refreshUnread();
  }

  async function uploadAttachments(publicId, messageId, files) {
    if (!publicId || !messageId || !files.length) return [];
    const failed = [];
    for (const f of files) {
      try {
        const b64 = await readFileAsBase64(f);
        await supportFetch(`/tickets/${encodeURIComponent(publicId)}/attachments`, {
          method: "POST",
          body: JSON.stringify({
            message_id: messageId,
            filename: f.name,
            mime_type: mimeOf(f) || "text/plain",
            content_base64: b64,
          }),
        });
      } catch {
        failed.push(f.name);
      }
    }
    return failed;
  }

  function statusClass(status) {
    if (status === "waiting_customer") return "cd-badge cd-badge--warn";
    if (status === "waiting_admin" || status === "open") return "cd-badge cd-badge--accent";
    if (status === "resolved") return "cd-badge cd-badge--ok";
    return "cd-badge";
  }

  function render() {
    const l = L();
    const lang = getLang();
    const slaText = state.meta?.sla?.[lang] || l.slaFallback;
    const active = document.activeElement;
    const focusName = active && root.contains(active) ? active.getAttribute("name") || active.getAttribute("data-sup-reply") && "reply" : "";
    const selStart = active && "selectionStart" in active ? active.selectionStart : null;
    if (!skipDraftCapture) captureDrafts();
    skipDraftCapture = false;
    root.replaceChildren();

    const wrap = el("div", { class: "cd-sup" });
    wrap.append(
      el(
        "div",
        { class: "cd-sup-lead" },
        el("p", { class: "cd-sup-sla" }, slaText),
        el("p", { class: "cd-sup-privacy" }, l.privacy)
      )
    );

    if (state.loading && !state.tickets.length && !state.creating) {
      wrap.append(el("div", { class: "cd-sup-state", role: "status" }, l.loading));
      root.append(wrap);
      return;
    }

    if (state.authRequired) {
      wrap.append(
        el(
          "div",
          { class: "cd-sup-state cd-sup-state--auth", role: "alert" },
          el("h3", {}, l.loginTitle),
          el("p", {}, l.loginBody)
        )
      );
      root.append(wrap);
      return;
    }

    if (state.error) {
      wrap.append(
        el(
          "div",
          { class: "cd-sup-alert", role: "alert" },
          el("p", {}, state.error),
          el(
            "button",
            {
              type: "button",
              class: "cd-sup-btn cd-sup-btn--ghost",
              onclick: () => {
                state.error = "";
                loadListAndThread({ preserveDraft: true });
              },
            },
            l.retry
          )
        )
      );
    }

    if (state.notice) {
      wrap.append(el("div", { class: "cd-sup-notice", role: "status" }, state.notice));
    }

    const filtered = state.tickets.filter((t) => matchesFilter(t, state.filter));
    const layout = el("div", {
      class: `cd-sup-layout${state.creating || state.mobileThread ? " is-thread-open" : ""}`,
    });

    layout.append(buildListPane(l, lang, filtered));
    layout.append(state.creating ? buildCreateForm(l) : buildThreadView(l, lang));
    wrap.append(layout);
    root.append(wrap);
    const alertBox = wrap.querySelector(".cd-sup-alert");
    if (alertBox) pulseFeedback(alertBox);
    lastMsgCount = state.thread?.messages?.length || 0;
    paintedOnce = true;

    const msgBox = wrap.querySelector(".cd-sup-messages");
    if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;

    if (focusName) {
      const next =
        focusName === "reply"
          ? wrap.querySelector("[data-sup-reply]")
          : wrap.querySelector(`[name="${focusName}"]`);
      if (next && typeof next.focus === "function") {
        next.focus();
        if (selStart != null && typeof next.setSelectionRange === "function") {
          try {
            next.setSelectionRange(selStart, selStart);
          } catch {
            /* ignore */
          }
        }
      }
    }
  }

  function buildListPane(l, lang, filtered) {
    const pane = el("div", { class: "cd-sup-list" });
    pane.append(
      el(
        "div",
        { class: "cd-sup-list-head" },
        el(
          "div",
          { class: "cd-sup-filters", role: "tablist", "aria-label": l.filterAll },
          [
            ["all", l.filterAll],
            ["open", l.filterOpen],
            ["wait", l.filterWait],
            ["done", l.filterDone],
          ].map(([id, label]) =>
            el(
              "button",
              {
                type: "button",
                class: `cd-sup-filter${state.filter === id ? " is-active" : ""}`,
                "aria-pressed": state.filter === id ? "true" : "false",
                onclick: () => {
                  state.filter = id;
                  render();
                },
              },
              label
            )
          )
        ),
        el(
          "button",
          {
            type: "button",
            class: "cd-sup-btn cd-sup-btn--primary",
            onclick: () => {
              state.creating = true;
              state.confirmClose = false;
              state.mobileThread = true;
              state.notice = "";
              render();
            },
          },
          l.newBtn
        )
      )
    );

    if (!state.tickets.length) {
      pane.append(
        el(
          "div",
          { class: "cd-sup-empty" },
          el("p", {}, l.emptyList),
          el(
            "button",
            {
              type: "button",
              class: "cd-sup-btn cd-sup-btn--primary",
              onclick: () => {
                state.creating = true;
                state.mobileThread = true;
                render();
              },
            },
            l.firstBtn
          )
        )
      );
      return pane;
    }

    if (!filtered.length) {
      pane.append(el("div", { class: "cd-sup-empty" }, el("p", {}, l.emptyFilter)));
      return pane;
    }

    const items = el("div", { class: "cd-sup-items" });
    filtered.forEach((t, idx) => {
      const active = !state.creating && state.selected === t.public_id;
      items.append(
        el(
          "button",
          {
            type: "button",
            class: `cd-sup-item${active ? " is-active" : ""}${t.unread_count > 0 ? " is-unread" : ""}${paintedOnce || prefersReducedMotion() ? "" : " is-enter"}`,
            style: paintedOnce || prefersReducedMotion() ? undefined : { animationDelay: `${Math.min(idx, 6) * 40}ms` },
            onclick: async () => {
              state.creating = false;
              state.confirmClose = false;
              state.selected = t.public_id;
              state.mobileThread = true;
              state.threadLoading = true;
              state.thread = null;
              await loadListAndThread({ preserveDraft: true });
            },
          },
          el(
            "div",
            { class: "cd-sup-item-top" },
            el("span", { class: "cd-sup-item-id" }, t.public_id),
            t.unread_count > 0
              ? el("span", { class: "cd-badge cd-badge--accent cd-sup-unread" }, String(t.unread_count))
              : el("span", { class: "cd-sup-item-time" }, fmtTime(t.last_message_at, lang))
          ),
          el("div", { class: "cd-sup-item-subject" }, t.subject),
          el(
            "div",
            { class: "cd-sup-item-meta" },
            el("span", { class: statusClass(t.status) }, l.status[t.status] || t.status),
            el("span", { class: "cd-sup-item-cat" }, l.cats[t.category] || t.category)
          )
        )
      );
    });
    pane.append(items);
    return pane;
  }

  function fileField(l, name) {
    const hint = el("p", { class: "cd-sup-file-error", hidden: true, role: "alert" });
    const input = el("input", {
      type: "file",
      name,
      accept: "image/png,image/jpeg,image/webp,text/plain,.txt",
      multiple: true,
      class: "cd-sup-file",
      onchange: () => {
        const check = validateFiles(input.files, l);
        hint.hidden = check.ok;
        hint.textContent = check.ok ? "" : check.error;
      },
    });
    return { input, hint };
  }

  function bindSecretAndCount(ta, warn, counter, l, max) {
    const sync = () => {
      const show = SECRET_WARN_RE.test(ta.value);
      warn.hidden = !show;
      if (show) pulseFeedback(warn);
      counter.textContent = l.charCount(ta.value.length, max);
    };
    ta.addEventListener("input", sync);
    sync();
  }

  function buildCreateForm(l) {
    const d = state.createDraft;
    const subInput = el("input", {
      class: "cd-sup-input",
      type: "text",
      name: "subject",
      maxlength: "140",
      required: true,
      value: d.subject,
      autocomplete: "off",
    });
    const catSel = el(
      "select",
      { class: "cd-sup-input", name: "category" },
      Object.entries(l.cats).map(([k, label]) => el("option", { value: k, selected: d.category === k }, label))
    );
    catSel.value = d.category || "billing";
    const modelSel = el(
      "select",
      { class: "cd-sup-input", name: "model" },
      el("option", { value: "" }, "—"),
      el("option", { value: "deepseek-v4.1-flash" }, "deepseek-v4.1-flash"),
      el("option", { value: "kimi-k3.2-flash" }, "kimi-k3.2-flash")
    );
    modelSel.value = d.model || "";
    const orderInput = el("input", {
      class: "cd-sup-input cd-sup-input--mono",
      type: "text",
      name: "order",
      maxlength: "64",
      placeholder: "ord_…",
      value: d.orderId,
      autocomplete: "off",
    });
    const secretWarn = el("div", { class: "cd-sup-warn", hidden: true }, l.secretWarn);
    const counter = el("span", { class: "cd-sup-count" }, l.charCount((d.body || "").length, 4000));
    const bodyTa = el("textarea", {
      class: "cd-sup-input cd-sup-textarea",
      name: "body",
      rows: "6",
      maxlength: "4000",
      required: true,
    });
    bodyTa.value = d.body || "";
    bindSecretAndCount(bodyTa, secretWarn, counter, l, 4000);
    const files = fileField(l, "files");
    const formError = el("p", { class: "cd-sup-file-error", hidden: true, role: "alert" });
    const submitBtn = el("button", { type: "submit", class: "cd-sup-btn cd-sup-btn--primary", disabled: state.sending }, state.sending ? l.sending : l.create);

    const form = el(
      "form",
      {
        class: "cd-sup-thread cd-sup-create",
        "data-sup-create": "1",
        onsubmit: async (e) => {
          e.preventDefault();
          if (state.sending) return;
          captureDrafts();
          const subject = subInput.value.trim();
          const body = bodyTa.value.trim();
          if (subject.length < 2 || body.length < 2) {
            formError.hidden = false;
            formError.textContent = l.needFields;
            return;
          }
          const checked = validateFiles(files.input.files, l);
          if (!checked.ok) {
            files.hint.hidden = false;
            files.hint.textContent = checked.error;
            return;
          }
          state.sending = true;
          formError.hidden = true;
          submitBtn.disabled = true;
          submitBtn.textContent = l.sending;
          try {
            const context = {};
            if (modelSel.value) context.model = modelSel.value;
            if (orderInput.value.trim()) context.order_id = orderInput.value.trim();
            const res = await supportFetch("/tickets", {
              method: "POST",
              body: JSON.stringify({
                subject,
                category: catSel.value,
                body_text: body,
                client_msg_id: newClientId("c"),
                context,
              }),
            });
            const publicId = res?.ticket?.public_id;
            let messageId = res?.message?.id;
            if (!messageId && publicId) {
              const th = await supportFetch(`/tickets/${encodeURIComponent(publicId)}`).catch(() => null);
              messageId = th?.messages?.[0]?.id;
            }
            const failed = await uploadAttachments(publicId, messageId, checked.files);
            state.creating = false;
            state.selected = publicId || "";
            state.mobileThread = true;
            state.createDraft = { subject: "", category: "billing", model: "", orderId: "", body: "" };
            state.notice = failed.length ? l.attachFail : "";
            skipDraftCapture = true;
            await loadListAndThread({ preserveDraft: false });
          } catch (err) {
            state.error = friendlyError(err, l);
            render();
          } finally {
            state.sending = false;
            if (!disposed) render();
          }
        },
      },
      el(
        "div",
        { class: "cd-sup-thread-head" },
        el(
          "button",
          {
            type: "button",
            class: "cd-sup-back",
            onclick: () => {
              captureDrafts();
              state.creating = false;
              state.mobileThread = false;
              render();
            },
          },
          l.back
        ),
        el("h3", {}, l.newBtn)
      ),
      el("label", { class: "cd-sup-field" }, l.subject, subInput),
      el(
        "div",
        { class: "cd-sup-create-grid" },
        el("label", { class: "cd-sup-field" }, l.category, catSel),
        el("label", { class: "cd-sup-field" }, l.model, modelSel),
        el("label", { class: "cd-sup-field" }, l.orderId, orderInput)
      ),
      el("label", { class: "cd-sup-field" }, el("span", { class: "cd-sup-field-row" }, l.message, counter), bodyTa, secretWarn),
      el("label", { class: "cd-sup-field" }, l.attach, files.input, files.hint),
      formError,
      el(
        "div",
        { class: "cd-sup-actions" },
        el(
          "button",
          {
            type: "button",
            class: "cd-sup-btn cd-sup-btn--ghost",
            onclick: () => {
              captureDrafts();
              state.creating = false;
              state.mobileThread = false;
              render();
            },
          },
          l.cancel
        ),
        submitBtn
      )
    );
    return form;
  }

  function buildThreadView(l, lang) {
    const pane = el("div", { class: "cd-sup-thread" });
    pane.append(
      el(
        "button",
        {
          type: "button",
          class: "cd-sup-back",
          onclick: () => {
            captureDrafts();
            state.mobileThread = false;
            state.confirmClose = false;
            render();
          },
        },
        l.back
      )
    );

    if (state.threadLoading && !state.thread?.ticket) {
      pane.append(el("div", { class: "cd-sup-state", role: "status" }, l.threadLoading));
      return pane;
    }

    if (!state.thread?.ticket) {
      pane.append(
        el(
          "div",
          { class: "cd-sup-empty cd-sup-empty--thread" },
          el("p", {}, state.tickets.length ? l.selectHint : l.emptyList)
        )
      );
      return pane;
    }

    const t = state.thread.ticket;
    const ctx = t.context && typeof t.context === "object" ? t.context : {};
    pane.append(
      el(
        "div",
        { class: "cd-sup-thread-head" },
        el(
          "div",
          {},
          el("div", { class: "cd-sup-thread-id" }, t.public_id),
          el("h3", {}, t.subject),
          el(
            "div",
            { class: "cd-sup-thread-meta" },
            el("span", { class: statusClass(t.status) }, l.status[t.status] || t.status),
            el("span", { class: "cd-sup-item-cat" }, l.cats[t.category] || t.category),
            ctx.model ? el("span", { class: "cd-sup-item-cat" }, `${l.contextModel} ${ctx.model}`) : null,
            ctx.order_id ? el("span", { class: "cd-sup-item-cat" }, `${l.contextOrder} ${ctx.order_id}`) : null
          )
        )
      )
    );

    const messages = state.thread.messages || [];
    const msgList = el("div", { class: "cd-sup-messages" });
    if (!messages.length) {
      msgList.append(el("div", { class: "cd-sup-empty" }, l.emptyThread));
    } else {
      messages.forEach((m, idx) => {
        const mine = m.sender_type === "customer";
        const fresh = idx === messages.length - 1 && messages.length > lastMsgCount;
        const bubble = el(
          "article",
          { class: `cd-sup-msg${mine ? " is-customer" : ""}${fresh && !prefersReducedMotion() ? " is-fresh" : ""}` },
          el(
            "div",
            { class: "cd-sup-msg-meta" },
            el("span", {}, m.sender_display || (mine ? "您" : "CacheDeep Support")),
            el("span", {}, fmtTime(m.created_at, lang))
          ),
          el("div", { class: "cd-sup-msg-body" }, m.body_text || "")
        );
        if (m.attachments?.length) {
          bubble.append(
            el(
              "div",
              { class: "cd-sup-attach-list" },
              m.attachments.map((a) => {
                const href = `${SUPPORT_API}/attachments/${encodeURIComponent(a.id)}`;
                const isImg = String(a.mime_type || "").startsWith("image/");
                return el(
                  "a",
                  { class: "cd-sup-attach", href, download: a.original_name || "attachment" },
                  isImg ? el("img", { src: href, alt: a.original_name || "", class: "cd-sup-attach-img" }) : null,
                  el("span", {}, a.original_name || "attachment")
                );
              })
            )
          );
        }
        msgList.append(bubble);
      });
    }
    pane.append(msgList);

    if (t.status === "closed") pane.append(el("p", { class: "cd-sup-hint" }, l.closedHint));
    else if (t.status === "resolved") pane.append(el("p", { class: "cd-sup-hint" }, l.resolvedHint));

    const secretWarn = el("div", { class: "cd-sup-warn", hidden: true }, l.secretWarn);
    const counter = el("span", { class: "cd-sup-count" }, "");
    const replyTa = el("textarea", {
      class: "cd-sup-input cd-sup-textarea",
      "data-sup-reply": "1",
      rows: "4",
      maxlength: "4000",
      placeholder: l.placeholder,
    });
    replyTa.value = state.replyDrafts[t.public_id] || "";
    bindSecretAndCount(replyTa, secretWarn, counter, l, 4000);
    replyTa.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        replyTa.form?.requestSubmit();
      }
    });
    const files = fileField(l, "reply-files");
    const formError = el("p", { class: "cd-sup-file-error", hidden: true, role: "alert" });

    const compose = el(
      "form",
      {
        class: "cd-sup-composer",
        onsubmit: async (e) => {
          e.preventDefault();
          if (state.sending) return;
          const text = replyTa.value.trim();
          if (text.length < 1) {
            formError.hidden = false;
            formError.textContent = l.needReply;
            return;
          }
          const checked = validateFiles(files.input.files, l);
          if (!checked.ok) {
            files.hint.hidden = false;
            files.hint.textContent = checked.error;
            return;
          }
          state.sending = true;
          formError.hidden = true;
          try {
            const res = await supportFetch(`/tickets/${encodeURIComponent(t.public_id)}/messages`, {
              method: "POST",
              body: JSON.stringify({
                body_text: text,
                client_msg_id: newClientId("m"),
              }),
            });
            const failed = await uploadAttachments(t.public_id, res?.message?.id, checked.files);
            state.replyDrafts[t.public_id] = "";
            state.notice = failed.length ? l.attachFail : "";
            state.confirmClose = false;
            skipDraftCapture = true;
            await loadListAndThread({ preserveDraft: false });
          } catch (err) {
            state.replyDrafts[t.public_id] = text;
            state.error = friendlyError(err, l);
            render();
          } finally {
            state.sending = false;
            if (!disposed) render();
          }
        },
      },
      el("div", { class: "cd-sup-field-row" }, el("span", {}, l.sendHint), counter),
      replyTa,
      secretWarn,
      el("label", { class: "cd-sup-field" }, l.attach, files.input, files.hint),
      formError,
      state.confirmClose
        ? el(
            "div",
            { class: "cd-sup-confirm", role: "alertdialog", "aria-label": l.closeConfirm },
            el("p", {}, l.closeConfirm),
            el(
              "div",
              { class: "cd-sup-actions" },
              el(
                "button",
                {
                  type: "button",
                  class: "cd-sup-btn cd-sup-btn--ghost",
                  onclick: () => {
                    state.confirmClose = false;
                    render();
                  },
                },
                l.keepOpen
              ),
              el(
                "button",
                {
                  type: "button",
                  class: "cd-sup-btn cd-sup-btn--primary",
                  disabled: state.sending,
                  onclick: async () => {
                    if (state.sending) return;
                    state.sending = true;
                    try {
                      await supportFetch(`/tickets/${encodeURIComponent(t.public_id)}/close`, { method: "POST" });
                      state.confirmClose = false;
                      await loadListAndThread({ preserveDraft: true });
                    } catch (err) {
                      state.error = friendlyError(err, l);
                      render();
                    } finally {
                      state.sending = false;
                      if (!disposed) render();
                    }
                  },
                },
                l.confirmClose
              )
            )
          )
        : el(
            "div",
            { class: "cd-sup-actions" },
            t.status !== "closed"
              ? el(
                  "button",
                  {
                    type: "button",
                    class: "cd-sup-btn cd-sup-btn--ghost",
                    onclick: () => {
                      state.confirmClose = true;
                      render();
                    },
                  },
                  l.closeTicket
                )
              : el("span"),
            el(
              "button",
              { type: "submit", class: "cd-sup-btn cd-sup-btn--primary", disabled: state.sending },
              state.sending ? l.sending : l.send
            )
          )
    );
    pane.append(compose);
    return pane;
  }

  const onVis = () => {
    if (document.visibilityState === "visible") {
      refreshUnread();
      if (!state.creating) loadListAndThread({ preserveDraft: true, silent: true });
    }
  };
  document.addEventListener("visibilitychange", onVis);
  const stopLang = onLangChange(() => {
    if (!disposed) render();
  });
  pollTimer = setInterval(() => {
    refreshUnread();
    if (!state.creating && document.visibilityState === "visible") {
      loadListAndThread({ preserveDraft: true, silent: true });
    }
  }, UNREAD_POLL_MS);
  loadListAndThread({ preserveDraft: false });

  return {
    refresh: () => loadListAndThread({ preserveDraft: true }),
    destroy() {
      disposed = true;
      clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVis);
      stopLang?.();
    },
  };
}

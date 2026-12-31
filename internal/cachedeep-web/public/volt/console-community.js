/**
 * CacheDeep customer console — community discussion board.
 * Mounts inside /console/#community (and guest /console/#community browse).
 * XSS: zero innerHTML with user/server strings — safe-render.js DOM builders only.
 */
import { el, renderBenchCard, renderMarkdown } from "./safe-render.js?v=cm-04";
import { getLang } from "./i18n.js?v=v7-08c";

const SECRET_RE =
  /\bsk-[A-Za-z0-9_-]{16,}|\bBearer\s+[A-Za-z0-9._-]{20,}|\bnap_[A-Za-z0-9_-]{16,}|\bcdmcp_[A-Za-z0-9_-]{16,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i;

const LABELS = {
  "zh-Hant": {
    kicker: "",
    title: "討論區",
    lead: "分享實測數據、接入技巧與功能許願；禁止廣告與外洩金鑰。",
    newBtn: "發表討論",
    profileBtn: "設定暱稱",
    editProfile: "編輯暱稱",
    loginBtn: "登入",
    guestHint: "目前為唯讀瀏覽，登入後即可發文、回覆與收藏。",
    viewsGroup: "檢視",
    catsGroup: "分類",
    noHandle: "尚未設定公開暱稱",
    all: "全部",
    viewAll: "全部討論",
    viewMine: "我的討論",
    viewSaved: "我的收藏",
    sortActive: "最新動態",
    sortTop: "最多讚",
    sortRecent: "新發布",
    search: "搜尋討論…",
    loading: "載入討論區中…",
    emptyTitle: "目前尚無討論",
    emptyBody: "成為第一位分享實測、技巧或功能許願的開發者。",
    emptySearch: "找不到符合的討論。試試其他關鍵字、分類或標籤。",
    emptyMine: "你尚未發表討論。",
    emptySaved: "尚未收藏任何討論。",
    loadFail: "暫時無法載入討論列表。",
    retry: "重試",
    replies: "則回覆",
    pinned: "置頂",
    accepted: "已採納解答",
    locked: "已鎖定",
    pending: "審核中",
    back: "返回討論列表",
    upvote: "讚",
    bookmark: "收藏",
    bookmarked: "已收藏",
    report: "檢舉",
    reply: "發表回覆",
    sendReply: "送出回覆",
    lockedReply: "此討論已鎖定",
    accept: "採納為解答",
    edit: "編輯",
    saveEdit: "儲存修改",
    cancel: "取消",
    composeTitle: "發表新討論",
    category: "分類",
    tags: "標籤（選填，最多 3 個）",
    subject: "標題",
    body: "內文（安全 Markdown）",
    preview: "Markdown 預覽",
    hidePreview: "隱藏預覽",
    bench: "附加結構化實測數據（選填）",
    publish: "發布討論",
    handle: "公開暱稱（3–24 字元）",
    bio: "簡介（選填，最多 160 字）",
    saveHandle: "儲存公開暱稱",
    profileLead: "討論區僅顯示你的匿名暱稱，絕不公開電郵、帳號 ID 或 API 金鑰。暱稱每 30 天可更改一次。",
    needLogin: "需要登入控制台",
    needLoginBody: "瀏覽與搜尋無需登入；發表討論、回覆、按讚與檢舉需先登入 CacheDeep 控制台帳號。",
    goLogin: "前往登入",
    secret: "偵測到疑似 API 金鑰、Token 或電郵地址，請移除後再送出。",
    reportTitle: "檢舉違規內容",
    reportReason: "檢舉原因",
    reportNote: "備註",
    reportSend: "送出檢舉",
    reasons: {
      ad_spam: "廣告／垃圾訊息／返傭推廣",
      scam_phishing: "詐騙或釣魚連結",
      secret_leak: "疑似外洩金鑰或個人隱私",
      abuse: "人身攻擊或惡意騷擾",
      other: "其他違規",
    },
    staff: "官方團隊",
    verified: "實測認證",
    helpful: "官方精選",
    prev: "上一頁",
    next: "下一頁",
    pageOf: (p, n) => `第 ${p} / ${n} 頁`,
    threads: (n) => `${n} 則討論`,
    replyCount: (n) => `${n} 則回覆`,
    cooldown: (h) => `新帳號冷卻中，約 ${h} 小時後可公開發文；現在送出的內容會先進入審核。`,
    unverified: "請先完成電郵驗證，再到討論區發文或回覆。",
    muted: "此帳號目前無法發文或回覆。",
    readOnly: "討論區目前為唯讀維護模式，可瀏覽歷史討論但暫時無法發文或回覆。",
    held: "內容已送出，將由管理員審核後公開。",
    reported: "已收到你的檢舉，管理員將儘速審查。",
    autoHidden: "感謝回報，此內容已達自動暫隱門檻，等待管理員複審。",
    missing: "找不到此討論，或該內容已被隱藏。",
    points: (n) => `${n} 積分`,
    redeem: "兌換 Deep",
    redeemLead: "積分兌換沿用既有社群規則；未開放時不會顯示付款或儲值流程。",
    close: "關閉",
    tagFilter: (t) => `標籤：${t}`,
    clearTag: "清除標籤",
    replyTo: "回覆此則",
    chars: (n, max) => `${n} / ${max}`,
  },
  "zh-Hans": {
    kicker: "",
    title: "讨论区",
    lead: "分享实测数据、接入技巧与功能许愿；禁止广告与泄露密钥。",
    newBtn: "发表讨论",
    profileBtn: "设置昵称",
    editProfile: "编辑昵称",
    loginBtn: "登录",
    guestHint: "当前为只读浏览，登录后即可发帖、回复与收藏。",
    viewsGroup: "视图",
    catsGroup: "分类",
    noHandle: "尚未设置公开昵称",
    all: "全部",
    viewAll: "全部讨论",
    viewMine: "我的讨论",
    viewSaved: "我的收藏",
    sortActive: "最新动态",
    sortTop: "最多赞",
    sortRecent: "新发布",
    search: "搜索讨论…",
    loading: "正在加载讨论区…",
    emptyTitle: "目前暂无讨论",
    emptyBody: "成为第一位分享实测、技巧或功能许愿的开发者。",
    emptySearch: "找不到符合的讨论。试试其他关键词、分类或标签。",
    emptyMine: "你尚未发表讨论。",
    emptySaved: "尚未收藏任何讨论。",
    loadFail: "暂时无法加载讨论列表。",
    retry: "重试",
    replies: "则回复",
    pinned: "置顶",
    accepted: "已采纳解答",
    locked: "已锁定",
    pending: "审核中",
    back: "返回讨论列表",
    upvote: "赞",
    bookmark: "收藏",
    bookmarked: "已收藏",
    report: "举报",
    reply: "发表回复",
    sendReply: "送出回复",
    lockedReply: "此讨论已锁定",
    accept: "采纳为解答",
    edit: "编辑",
    saveEdit: "保存修改",
    cancel: "取消",
    composeTitle: "发表新讨论",
    category: "分类",
    tags: "标签（选填，最多 3 个）",
    subject: "标题",
    body: "正文（安全 Markdown）",
    preview: "Markdown 预览",
    hidePreview: "隐藏预览",
    bench: "附加结构化实测数据（选填）",
    publish: "发布讨论",
    handle: "公开昵称（3–24 字符）",
    bio: "简介（选填，最多 160 字）",
    saveHandle: "保存公开昵称",
    profileLead: "讨论区仅显示你的匿名昵称，绝不公开邮箱、账号 ID 或 API 密钥。昵称每 30 天可更改一次。",
    needLogin: "需要登录控制台",
    needLoginBody: "浏览与搜索无需登录；发表讨论、回复、点赞与举报需先登录 CacheDeep 控制台账号。",
    goLogin: "前往登录",
    secret: "检测到疑似 API 密钥、Token 或邮箱地址，请移除后再送出。",
    reportTitle: "举报违规内容",
    reportReason: "举报原因",
    reportNote: "备注",
    reportSend: "送出举报",
    reasons: {
      ad_spam: "广告／垃圾信息／返佣推广",
      scam_phishing: "诈骗或钓鱼链接",
      secret_leak: "疑似泄露密钥或个人隐私",
      abuse: "人身攻击或恶意骚扰",
      other: "其他违规",
    },
    staff: "官方团队",
    verified: "实测认证",
    helpful: "官方精选",
    prev: "上一页",
    next: "下一页",
    pageOf: (p, n) => `第 ${p} / ${n} 页`,
    threads: (n) => `${n} 则讨论`,
    replyCount: (n) => `${n} 则回复`,
    cooldown: (h) => `新账号冷却中，约 ${h} 小时后可公开发文；现在送出的内容会先进入审核。`,
    unverified: "请先完成邮箱验证，再到讨论区发文或回复。",
    muted: "此账号目前无法发文或回复。",
    readOnly: "讨论区目前为只读维护模式，可浏览历史讨论但暂时无法发文或回复。",
    held: "内容已送出，将由管理员审核后公开。",
    reported: "已收到你的举报，管理员将尽快审查。",
    autoHidden: "感谢回报，此内容已达自动暂隐门槛，等待管理员复审。",
    missing: "找不到此讨论，或该内容已被隐藏。",
    points: (n) => `${n} 积分`,
    redeem: "兑换 Deep",
    redeemLead: "积分兑换沿用既有社区规则；未开放时不会显示付款或储值流程。",
    close: "关闭",
    tagFilter: (t) => `标签：${t}`,
    clearTag: "清除标签",
    replyTo: "回复此则",
    chars: (n, max) => `${n} / ${max}`,
  },
  en: {
    kicker: "",
    title: "Community",
    lead: "Benchmarks, integration tips, and feature requests. No ads or leaked keys.",
    newBtn: "New thread",
    profileBtn: "Set handle",
    editProfile: "Edit handle",
    loginBtn: "Sign in",
    guestHint: "Read-only view. Sign in to post, reply, or save threads.",
    viewsGroup: "Views",
    catsGroup: "Categories",
    noHandle: "Public handle not set",
    all: "All",
    viewAll: "All threads",
    viewMine: "My threads",
    viewSaved: "Saved",
    sortActive: "Latest activity",
    sortTop: "Most votes",
    sortRecent: "Newest",
    search: "Search threads…",
    loading: "Loading community…",
    emptyTitle: "No threads yet",
    emptyBody: "Be the first to share a benchmark, tip, or feature request.",
    emptySearch: "No threads match this search. Try another keyword, category, or tag.",
    emptyMine: "You have not posted a thread yet.",
    emptySaved: "You have not saved any threads yet.",
    loadFail: "The thread list could not be loaded.",
    retry: "Retry",
    replies: "replies",
    pinned: "Pinned",
    accepted: "Accepted answer",
    locked: "Locked",
    pending: "In review",
    back: "Back to threads",
    upvote: "Vote",
    bookmark: "Save",
    bookmarked: "Saved",
    report: "Report",
    reply: "Write a reply",
    sendReply: "Post reply",
    lockedReply: "This thread is locked",
    accept: "Accept answer",
    edit: "Edit",
    saveEdit: "Save changes",
    cancel: "Cancel",
    composeTitle: "New thread",
    category: "Category",
    tags: "Tags (optional, up to 3)",
    subject: "Title",
    body: "Body (safe Markdown)",
    preview: "Markdown preview",
    hidePreview: "Hide preview",
    bench: "Attach structured benchmark (optional)",
    publish: "Publish thread",
    handle: "Public handle (3–24 characters)",
    bio: "Bio (optional, up to 160 characters)",
    saveHandle: "Save public handle",
    profileLead: "The board shows only your handle. Email, account ID, and API keys stay private. Handles can change once every 30 days.",
    needLogin: "Console sign-in required",
    needLoginBody: "Reading stays open. Posting, replies, votes, and reports need a CacheDeep console account.",
    goLogin: "Go to sign-in",
    secret: "A possible API key, token, or email was detected. Remove it before sending.",
    reportTitle: "Report content",
    reportReason: "Reason",
    reportNote: "Note",
    reportSend: "Send report",
    reasons: {
      ad_spam: "Ads / spam / referral promo",
      scam_phishing: "Scam or phishing link",
      secret_leak: "Possible key or private data leak",
      abuse: "Harassment or abuse",
      other: "Other violation",
    },
    staff: "Staff",
    verified: "Verified bench",
    helpful: "Staff pick",
    prev: "Previous",
    next: "Next",
    pageOf: (p, n) => `Page ${p} / ${n}`,
    threads: (n) => `${n} threads`,
    replyCount: (n) => `${n} replies`,
    cooldown: (h) => `New-account cooldown: about ${h}h left. Posts sent now go to review first.`,
    unverified: "Verify your email before posting or replying.",
    muted: "This account cannot post or reply right now.",
    readOnly: "The board is read-only for maintenance. You can still read existing threads.",
    held: "Submitted. A moderator will publish it after review.",
    reported: "Report received. Moderators will review it.",
    autoHidden: "Thanks. This item reached the auto-hide threshold and is waiting for review.",
    missing: "This thread is missing or hidden.",
    points: (n) => `${n} pts`,
    redeem: "Redeem Deep",
    redeemLead: "Point redemption follows existing community rules. Payment flows stay off this page.",
    close: "Close",
    tagFilter: (t) => `Tag: ${t}`,
    clearTag: "Clear tag",
    replyTo: "Reply",
    chars: (n, max) => `${n} / ${max}`,
  },
};

function L() {
  return LABELS[getLang()] || LABELS["zh-Hant"];
}

function catLabel(c) {
  const lang = getLang();
  if (lang === "en") return c.label_en || c.label_zh;
  if (lang === "zh-Hans") return c.label_hans || c.label_zh;
  return c.label_zh;
}

function fmtAgo(ms) {
  if (!ms) return "—";
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  const lang = getLang();
  if (sec < 60) return lang === "en" ? "just now" : lang === "zh-Hans" ? "刚刚" : "剛剛";
  if (sec < 3600) {
    const n = Math.floor(sec / 60);
    return lang === "en" ? `${n}m ago` : lang === "zh-Hans" ? `${n} 分钟前` : `${n} 分鐘前`;
  }
  if (sec < 86400) {
    const n = Math.floor(sec / 3600);
    return lang === "en" ? `${n}h ago` : lang === "zh-Hans" ? `${n} 小时前` : `${n} 小時前`;
  }
  const n = Math.floor(sec / 86400);
  return lang === "en" ? `${n}d ago` : lang === "zh-Hans" ? `${n} 天前` : `${n} 天前`;
}

function parseCommunityHash() {
  const raw = String(location.hash || "").replace(/^#/, "");
  const m = /^community(?:\/t\/(\d+))?$/.exec(raw);
  if (m) return { threadId: m[1] ? Number(m[1]) : null };
  const legacy = /^t-(\d+)$/.exec(raw);
  if (legacy) return { threadId: Number(legacy[1]) };
  return { threadId: null };
}

function writeCommunityHash(threadId) {
  const next = threadId ? `#community/t/${threadId}` : "#community";
  if (location.hash === next) return;
  try {
    history.replaceState(null, "", next);
  } catch {
    location.hash = next;
  }
}

async function apiFetch(path, opts = {}) {
  const res = await fetch(`/api/community${path}`, {
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.headers || {}),
    },
    method: opts.method || "GET",
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.error;
    throw err;
  }
  return data;
}

/**
 * @param {HTMLElement} root
 * @param {{ signedIn?: boolean, onNeedLogin?: () => void }} [opts]
 */
export function mountCommunityPanel(root, opts = {}) {
  if (!root) return { refresh() {}, destroy() {}, openFromHash() {} };

  const signedInHint = Boolean(opts.signedIn);
  const onNeedLogin = typeof opts.onNeedLogin === "function" ? opts.onNeedLogin : () => {};
  let disposed = false;
  let lastViewKey = "";
  let searchTimer = null;
  const state = {
    meta: { categories: [], read_only: false, rewards_enabled: false, counts: { threads: 0, replies: 0 } },
    me: null,
    category: "all",
    sort: "active",
    q: "",
    tag: "",
    view: "all",
    page: 1,
    total: 0,
    limit: 20,
    items: [],
    thread: null,
    posts: [],
    mode: "list",
    banner: null,
    error: "",
    parentId: null,
  };

  const dialogEl = el("dialog", { class: "cd-cm-dialog" });
  root.replaceChildren();
  const shell = el("div", { class: "cd-cm" });
  root.append(shell, dialogEl);

  function t() {
    return L();
  }

  function signedIn() {
    return Boolean(state.me) || signedInHint;
  }

  function showBanner(msg, kind = "warn") {
    state.banner = msg ? { msg, kind } : null;
  }

  function openDialog(title, nodes) {
    dialogEl.replaceChildren(
      el(
        "div",
        { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" } },
        el("h3", {}, title),
        el("button", { type: "button", class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost", onclick: () => dialogEl.close() }, t().close)
      ),
      ...nodes
    );
    dialogEl.showModal();
  }

  function needLogin() {
    openDialog(t().needLogin, [
      el("p", { class: "cd-cm-lead" }, t().needLoginBody),
      el(
        "div",
        { class: "cd-cm-guest-cta" },
        el(
          "button",
          {
            type: "button",
            class: "cd-c-btn cd-c-btn--primary",
            onclick: () => {
              dialogEl.close();
              onNeedLogin();
            },
          },
          t().goLogin
        )
      ),
    ]);
  }

  function badgeNode(badge) {
    if (!badge) return null;
    const label = badge === "staff" ? t().staff : badge === "verified_bench" ? t().verified : badge;
    return el("span", { class: `cd-cm-role cd-cm-role--${badge}` }, label);
  }

  function openProfile(onDone) {
    const cur = state.me?.profile;
    const handleInput = el("input", { class: "cd-c-input", value: cur?.handle || "", maxlength: "24", required: true });
    const bioInput = el("input", { class: "cd-c-input", value: cur?.bio || "", maxlength: "160" });
    const errEl = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    const submitBtn = el("button", { type: "submit", class: "cd-c-btn cd-c-btn--primary" }, t().saveHandle);
    const form = el(
      "form",
      {
        class: "cd-cm-form",
        onsubmit: async (e) => {
          e.preventDefault();
          errEl.hidden = true;
          submitBtn.disabled = true;
          try {
            const r = await apiFetch("/me/profile", {
              method: "PUT",
              body: { handle: handleInput.value.trim(), bio: bioInput.value.trim() },
            });
            if (state.me) state.me.profile = r.profile;
            dialogEl.close();
            if (onDone) onDone();
            else paint();
          } catch (ex) {
            errEl.textContent = ex.message;
            errEl.hidden = false;
          } finally {
            submitBtn.disabled = false;
          }
        },
      },
      el("p", { class: "cd-cm-lead" }, t().profileLead),
      el("label", { class: "cd-cm-label" }, t().handle, handleInput),
      el("label", { class: "cd-cm-label" }, t().bio, bioInput),
      errEl,
      el("div", { class: "cd-cm-actions" }, submitBtn)
    );
    openDialog(t().profileBtn, [form]);
  }

  function ensureReady(next) {
    if (!state.me) {
      needLogin();
      return false;
    }
    if (!state.me.profile) {
      openProfile(next);
      return false;
    }
    return true;
  }

  function eligibilityNotes() {
    const notes = [];
    if (state.meta.read_only) notes.push(t().readOnly);
    const elig = state.me?.eligibility;
    if (state.me?.muted) notes.push(t().muted);
    if (elig && elig.email_verified === false) notes.push(t().unverified);
    if (elig?.in_cooldown) notes.push(t().cooldown(elig.cooldown_remaining_h || 0));
    return notes;
  }

  async function loadMe() {
    try {
      state.me = await apiFetch("/me");
    } catch {
      state.me = null;
    }
  }

  async function loadMeta() {
    try {
      state.meta = await apiFetch("/meta");
    } catch {
      /* keep defaults */
    }
  }

  async function loadList() {
    state.mode = "list";
    state.thread = null;
    state.posts = [];
    state.error = "";
    writeCommunityHash(null);
    paint({ loading: true });
    const qs = new URLSearchParams({ sort: state.sort, page: String(state.page), limit: String(state.limit) });
    if (state.category !== "all") qs.set("category", state.category);
    if (state.q.trim()) qs.set("q", state.q.trim());
    if (state.tag) qs.set("tag", state.tag);
    if (state.view === "mine") qs.set("mine", "1");
    if (state.view === "saved") qs.set("bookmarked", "1");
    try {
      const data = await apiFetch(`/threads?${qs.toString()}`);
      state.items = Array.isArray(data.items) ? data.items : [];
      state.total = Number(data.total || 0);
      state.page = Number(data.page || 1);
    } catch (ex) {
      state.items = [];
      state.total = 0;
      state.error = ex.status === 401 ? t().needLoginBody : t().loadFail;
    }
    if (!disposed) paint();
  }

  async function openThread(id) {
    state.mode = "thread";
    state.error = "";
    writeCommunityHash(id);
    paint({ loading: true });
    try {
      const data = await apiFetch(`/threads/${id}`);
      state.thread = data.thread;
      state.posts = Array.isArray(data.posts) ? data.posts : [];
    } catch {
      state.thread = null;
      state.posts = [];
      state.error = t().missing;
    }
    if (!disposed) paint();
  }

  async function toggleReaction(targetType, targetId, kind) {
    if (!ensureReady(() => toggleReaction(targetType, targetId, kind))) return;
    try {
      await apiFetch("/reactions", { method: "POST", body: { target_type: targetType, target_id: targetId, kind } });
      if (state.mode === "thread" && state.thread) await openThread(state.thread.id);
      else await loadList();
    } catch (ex) {
      showBanner(ex.message, "down");
      paint();
    }
  }

  function openReport(targetType, targetId) {
    if (!ensureReady(() => openReport(targetType, targetId))) return;
    const reason = el(
      "select",
      { class: "cd-c-select" },
      Object.entries(t().reasons).map(([value, label]) => el("option", { value }, label))
    );
    const note = el("textarea", { class: "cd-c-textarea", rows: "3", maxlength: "300" });
    const errEl = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    const form = el(
      "form",
      {
        class: "cd-cm-form",
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            const r = await apiFetch("/reports", {
              method: "POST",
              body: { target_type: targetType, target_id: targetId, reason: reason.value, note: note.value.trim() },
            });
            dialogEl.close();
            showBanner(r.autoHidden ? t().autoHidden : t().reported, "ok");
            if (r.autoHidden && targetType === "thread") await loadList();
            else paint();
          } catch (ex) {
            errEl.textContent = ex.message;
            errEl.hidden = false;
          }
        },
      },
      el("label", { class: "cd-cm-label" }, t().reportReason, reason),
      el("label", { class: "cd-cm-label" }, t().reportNote, note),
      errEl,
      el("button", { type: "submit", class: "cd-c-btn cd-c-btn--primary" }, t().reportSend)
    );
    openDialog(t().reportTitle, [form]);
  }

  function startCompose() {
    if (state.meta.read_only) {
      showBanner(t().readOnly, "warn");
      paint();
      return;
    }
    if (!ensureReady(startCompose)) return;
    state.mode = "compose";
    writeCommunityHash(null);
    paint();
  }

  function startProfilePage() {
    if (!state.me) {
      needLogin();
      return;
    }
    state.mode = "profile";
    paint();
  }

  function composerView() {
    const catSel = el(
      "select",
      { class: "cd-c-select" },
      (state.meta.categories || []).filter((c) => !c.staff_only).map((c) => el("option", { value: c.slug }, catLabel(c)))
    );
    const titleIn = el("input", { class: "cd-c-input", maxlength: "120", required: true });
    const tagsIn = el("input", { class: "cd-c-input", placeholder: "cursor, ttft" });
    const bodyIn = el("textarea", { class: "cd-c-textarea", rows: "10", maxlength: "12000", required: true });
    const countEl = el("div", { class: "cd-cm-count" }, t().chars(0, 12000));
    const warnEl = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    const previewWrap = el("div", { class: "cd-cm-preview", hidden: true });
    const bModel = el(
      "select",
      { class: "cd-c-select" },
      el("option", { value: "" }, "—"),
      el("option", { value: "deepseek-v4.1-flash" }, "deepseek-v4.1-flash"),
      el("option", { value: "kimi-k3.2-flash" }, "kimi-k3.2-flash"),
      el("option", { value: "other" }, "other")
    );
    const bTool = el("input", { class: "cd-c-input", maxlength: "40" });
    const bTtft = el("input", { class: "cd-c-input", type: "number", min: "1", max: "300000" });
    const bTps = el("input", { class: "cd-c-input", type: "number", step: "0.1", min: "0.1", max: "2000" });
    const bHit = el("input", { class: "cd-c-input", type: "number", step: "0.1", min: "0", max: "100" });
    const bWin = el(
      "select",
      { class: "cd-c-select" },
      el("option", { value: "" }, "—"),
      el("option", { value: "off_peak" }, getLang() === "en" ? "Off-peak" : "離峰"),
      el("option", { value: "peak" }, getLang() === "en" ? "Peak" : "高峰"),
      el("option", { value: "flat" }, getLang() === "en" ? "Flat" : "全日平價")
    );
    const errEl = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    const previewBtn = el("button", { type: "button", class: "cd-c-btn cd-c-btn--ghost" }, t().preview);
    previewBtn.addEventListener("click", () => {
      if (previewWrap.hidden) {
        previewWrap.replaceChildren(renderMarkdown(bodyIn.value));
        previewWrap.hidden = false;
        previewBtn.textContent = t().hidePreview;
      } else {
        previewWrap.hidden = true;
        previewBtn.textContent = t().preview;
      }
    });
    const sync = () => {
      countEl.textContent = t().chars(bodyIn.value.length, 12000);
      const leak = SECRET_RE.test(`${titleIn.value}\n${bodyIn.value}`);
      warnEl.textContent = t().secret;
      warnEl.hidden = !leak;
    };
    titleIn.addEventListener("input", sync);
    bodyIn.addEventListener("input", sync);

    return el(
      "section",
      { class: "cd-cm-composer" },
      el("h3", {}, t().composeTitle),
      el(
        "form",
        {
          class: "cd-cm-form",
          onsubmit: async (e) => {
            e.preventDefault();
            errEl.hidden = true;
            const payload = {
              category: catSel.value,
              title: titleIn.value.trim(),
              body_md: bodyIn.value.trim(),
              tags: tagsIn.value
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 3),
            };
            if (bModel.value) {
              payload.bench = {
                model: bModel.value,
                tool: bTool.value.trim(),
                window: bWin.value,
                ...(bTtft.value ? { ttft_ms: Number(bTtft.value) } : {}),
                ...(bTps.value ? { tps: Number(bTps.value) } : {}),
                ...(bHit.value ? { cache_hit_pct: Number(bHit.value) } : {}),
              };
            }
            try {
              const r = await apiFetch("/threads", { method: "POST", body: payload });
              if (r.status === "pending_review") showBanner(t().held, "warn");
              else showBanner(null);
              await loadMeta();
              await openThread(r.thread.id);
            } catch (ex) {
              errEl.textContent = ex.message;
              errEl.hidden = false;
            }
          },
        },
        el("div", { class: "cd-cm-grid2" }, el("label", { class: "cd-cm-label" }, t().category, catSel), el("label", { class: "cd-cm-label" }, t().tags, tagsIn)),
        el("label", { class: "cd-cm-label" }, t().subject, titleIn),
        el("label", { class: "cd-cm-label" }, t().body, bodyIn),
        countEl,
        warnEl,
        el("div", { class: "cd-cm-actions" }, previewBtn),
        previewWrap,
        el(
          "details",
          {},
          el("summary", {}, t().bench),
          el("div", { class: "cd-cm-grid2", style: { marginTop: "12px" } }, bModel, bTool, bTtft, bTps, bHit, bWin)
        ),
        errEl,
        el(
          "div",
          { class: "cd-cm-actions" },
          el("button", { type: "submit", class: "cd-c-btn cd-c-btn--primary" }, t().publish),
          el(
            "button",
            {
              type: "button",
              class: "cd-c-btn cd-c-btn--ghost",
              onclick: () => loadList(),
            },
            t().cancel
          )
        )
      )
    );
  }

  function profileView() {
    const cur = state.me?.profile;
    const handleInput = el("input", { class: "cd-c-input", value: cur?.handle || "", maxlength: "24", required: true });
    const bioInput = el("input", { class: "cd-c-input", value: cur?.bio || "", maxlength: "160" });
    const errEl = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    return el(
      "section",
      { class: "cd-cm-profile" },
      el("h3", {}, t().profileBtn),
      el("p", { class: "cd-cm-lead" }, t().profileLead),
      el(
        "form",
        {
          class: "cd-cm-form",
          onsubmit: async (e) => {
            e.preventDefault();
            errEl.hidden = true;
            try {
              const r = await apiFetch("/me/profile", {
                method: "PUT",
                body: { handle: handleInput.value.trim(), bio: bioInput.value.trim() },
              });
              state.me.profile = r.profile;
              await loadList();
            } catch (ex) {
              errEl.textContent = ex.message;
              errEl.hidden = false;
            }
          },
        },
        el("label", { class: "cd-cm-label" }, t().handle, handleInput),
        el("label", { class: "cd-cm-label" }, t().bio, bioInput),
        errEl,
        el(
          "div",
          { class: "cd-cm-actions" },
          el("button", { type: "submit", class: "cd-c-btn cd-c-btn--primary" }, t().saveHandle),
          el("button", { type: "button", class: "cd-c-btn cd-c-btn--ghost", onclick: () => loadList() }, t().cancel)
        )
      )
    );
  }

  function emptyState() {
    let title = t().emptyTitle;
    let body = t().emptyBody;
    if (state.error) {
      return el(
        "div",
        { class: "cd-cm-error" },
        el("h3", {}, t().loadFail),
        el("p", {}, state.error),
        el("button", { type: "button", class: "cd-c-btn", onclick: () => loadList() }, t().retry)
      );
    }
    if (state.q || state.tag || state.category !== "all") {
      title = t().emptySearch;
      body = "";
    } else if (state.view === "mine") {
      title = t().emptyMine;
      body = t().emptyBody;
    } else if (state.view === "saved") {
      title = t().emptySaved;
      body = "";
    }
    return el(
      "div",
      { class: "cd-cm-empty" },
      el("h3", {}, title),
      body ? el("p", {}, body) : null,
      el(
        "button",
        {
          type: "button",
          class: "cd-c-btn cd-c-btn--primary",
          onclick: () => startCompose(),
        },
        t().newBtn
      )
    );
  }

  function plainExcerpt(raw, max = 140) {
    let s = String(raw || "");
    s = s.replace(/```[\s\S]*?```/g, " ");
    const noTable = s.replace(/^\s*\|.*\|\s*$/gm, " ");
    if (noTable.replace(/^\s*#{1,6}\s+.*$/gm, "").trim().length >= 20) s = noTable;
    else s = s.replace(/\|[\s|:-]{3,}\|/g, " ");
    s = s.replace(/#{1,6}\s+/g, "");
    s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    s = s.replace(/`([^`]+)`/g, "$1");
    s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
    s = s.replace(/__([^_]+)__/g, "$1");
    s = s.replace(/(?:^|\s)[-*+]\s+/g, " ");
    s = s.replace(/\|/g, " · ");
    s = s.replace(/(?:\s*·\s*){2,}/g, " · ");
    s = s.replace(/^\s*·\s*|\s*·\s*$/g, "");
    s = s.replace(/\s+/g, " ").trim();
    if (s.length <= max) return s;
    return `${s.slice(0, max - 1).replace(/[\s·,，、;；:：]+$/g, "")}…`;
  }

  function svgIcon(d, size = 14, sw = 1.6) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", String(sw));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    return svg;
  }

  function replyIcon() {
    return svgIcon("M2.5 3.5h11v7.5H6.8L3.5 13.5v-2.5h-1z", 14, 1.45);
  }

  function chevronUpIcon() {
    return svgIcon("M4 9.75 8 5.75l4 4", 14, 1.75);
  }

  function pinIcon() {
    return svgIcon("M5.5 2.5h5l-.6 4 2.1 2v1H4v-1l2.1-2-.6-4zM8 9.5v4", 12, 1.5);
  }

  function searchIcon() {
    return svgIcon("M7.25 12.25a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM13.5 13.5l-2.6-2.6", 14, 1.6);
  }

  function listView() {
    const catMap = new Map((state.meta.categories || []).map((c) => [c.slug, catLabel(c)]));
    const pages = Math.max(1, Math.ceil(state.total / state.limit) || 1);
    return el(
      "div",
      { class: "cd-cm-list" },
      state.items.length
        ? state.items.map((th) => {
            const excerpt = plainExcerpt(th.excerpt || "", 120);
            const replies = Number(th.reply_count || 0);
            const tags = (th.tags || []).slice(0, 2);
            return el(
              "article",
              { class: `cd-cm-row${th.pinned ? " is-pinned" : ""}` },
              el(
                "button",
                {
                  type: "button",
                  class: `cd-cm-vote${th.upvoted ? " is-on" : ""}`,
                  "aria-label": `${t().upvote} (${th.upvote_count || 0})`,
                  onclick: () => toggleReaction("thread", th.id, "upvote"),
                },
                chevronUpIcon(),
                el("span", { class: "cd-cm-vote_num" }, String(th.upvote_count || 0))
              ),
              el(
                "div",
                { class: "cd-cm-body" },
                el(
                  "div",
                  { class: "cd-cm-titleline" },
                  th.pinned ? el("span", { class: "cd-cm-pin" }, pinIcon(), el("span", {}, t().pinned)) : null,
                  el(
                    "button",
                    { type: "button", class: "cd-cm-titlebtn", onclick: () => openThread(th.id) },
                    th.title
                  )
                ),
                excerpt ? el("p", { class: "cd-cm-excerpt" }, excerpt) : null,
                el(
                  "div",
                  { class: "cd-cm-meta" },
                  el("span", { class: "cd-cm-author" }, th.author?.handle || "—"),
                  badgeNode(th.author?.badge),
                  el("span", { class: "cd-cm-dot", "aria-hidden": "true" }, "·"),
                  el("span", { class: "cd-cm-cat" }, catMap.get(th.category) || th.category),
                  el("span", { class: "cd-cm-dot", "aria-hidden": "true" }, "·"),
                  el("span", { class: "cd-cm-time" }, fmtAgo(th.last_activity_at)),
                  th.status === "locked" ? el("span", { class: "cd-cm-role cd-cm-role--muted" }, t().locked) : null,
                  th.status === "pending_review" ? el("span", { class: "cd-cm-role cd-cm-role--warn" }, t().pending) : null,
                  th.accepted_post_id ? el("span", { class: "cd-cm-role cd-cm-role--ok" }, t().accepted) : null,
                  tags.length
                    ? el(
                        "span",
                        { class: "cd-cm-tags" },
                        tags.map((tag) =>
                          el(
                            "button",
                            {
                              type: "button",
                              class: "cd-cm-tag",
                              onclick: () => {
                                state.tag = tag;
                                state.page = 1;
                                loadList();
                              },
                            },
                            `#${tag}`
                          )
                        )
                      )
                    : null
                )
              ),
              el(
                "button",
                {
                  type: "button",
                  class: `cd-cm-replies${replies > 0 ? " has-replies" : ""}`,
                  "aria-label": t().replyCount(replies),
                  onclick: () => openThread(th.id),
                },
                replyIcon(),
                el("span", {}, String(replies))
              )
            );
          })
        : emptyState(),
      state.total > state.limit
        ? el(
            "div",
            { class: "cd-cm-pager" },
            el(
              "button",
              {
                type: "button",
                class: "cd-c-btn",
                disabled: state.page <= 1,
                onclick: () => {
                  state.page -= 1;
                  loadList();
                },
              },
              t().prev
            ),
            el("span", { class: "cd-cm-count" }, t().pageOf(state.page, pages)),
            el(
              "button",
              {
                type: "button",
                class: "cd-c-btn",
                disabled: state.page >= pages,
                onclick: () => {
                  state.page += 1;
                  loadList();
                },
              },
              t().next
            )
          )
        : null
    );
  }

  function threadView() {
    if (state.error || !state.thread) {
      return el(
        "div",
        { class: "cd-cm-error" },
        el("h3", {}, t().missing),
        el("button", { type: "button", class: "cd-c-btn", onclick: () => loadList() }, t().back)
      );
    }
    const th = state.thread;
    const replyTa = el("textarea", { class: "cd-c-textarea", rows: "5", maxlength: "6000" });
    const replyWarn = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    const replyErr = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    replyTa.addEventListener("input", () => {
      replyWarn.textContent = t().secret;
      replyWarn.hidden = !SECRET_RE.test(replyTa.value);
    });

    const nested = new Map();
    for (const p of state.posts) {
      const key = p.parent_id || 0;
      if (!nested.has(key)) nested.set(key, []);
      nested.get(key).push(p);
    }

    function postNode(p, nestedFlag) {
      const accepted = th.accepted_post_id === p.id;
      return el(
        "div",
        { class: `cd-cm-post${accepted ? " is-accepted" : ""}${p.is_helpful ? " is-helpful" : ""}${nestedFlag ? " is-nested" : ""}` },
        el(
          "div",
          { class: "cd-cm-meta" },
          el("span", { class: "cd-cm-author" }, p.author?.handle || "—"),
          badgeNode(p.author?.badge),
          accepted ? el("span", { class: "cd-cm-role cd-cm-role--ok" }, t().accepted) : null,
          p.is_helpful ? el("span", { class: "cd-cm-role cd-cm-role--ok" }, t().helpful) : null,
          p.status === "pending_review" ? el("span", { class: "cd-cm-role cd-cm-role--warn" }, t().pending) : null,
          el("span", { class: "cd-cm-dot", "aria-hidden": "true" }, "·"),
          el("span", { class: "cd-cm-time" }, fmtAgo(p.created_at))
        ),
        renderMarkdown(p.body_md),
        el(
          "div",
          { class: "cd-cm-actions" },
          el(
            "button",
            {
              type: "button",
              class: `cd-c-btn cd-c-btn--sm${p.upvoted ? " cd-c-btn--primary" : ""}`,
              onclick: () => toggleReaction("post", p.id, "upvote"),
            },
            `▲ ${p.upvote_count || 0}`
          ),
          th.status !== "locked"
            ? el(
                "button",
                {
                  type: "button",
                  class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost",
                  onclick: () => {
                    state.parentId = p.id;
                    replyTa.focus();
                  },
                },
                t().replyTo
              )
            : null,
          th.is_author && !p.is_author && !accepted
            ? el(
                "button",
                {
                  type: "button",
                  class: "cd-c-btn cd-c-btn--sm",
                  onclick: async () => {
                    try {
                      await apiFetch(`/threads/${th.id}/accept`, { method: "POST", body: { post_id: p.id } });
                      await openThread(th.id);
                    } catch (ex) {
                      showBanner(ex.message, "down");
                      paint();
                    }
                  },
                },
                t().accept
              )
            : null,
          p.is_author
            ? el(
                "button",
                {
                  type: "button",
                  class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost",
                  onclick: () => openEditPost(p),
                },
                t().edit
              )
            : null,
          el("button", { type: "button", class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost", onclick: () => openReport("post", p.id) }, t().report)
        ),
        ...(nested.get(p.id) || []).map((child) => postNode(child, true))
      );
    }

    return el(
      "div",
      {},
      el("button", { type: "button", class: "cd-cm-back", onclick: () => loadList() }, `← ${t().back}`),
      el(
        "article",
        { class: "cd-cm-detail" },
        el(
          "div",
          { class: "cd-cm-meta" },
          th.pinned ? el("span", { class: "cd-cm-pin" }, pinIcon(), el("span", {}, t().pinned)) : null,
          el("span", { class: "cd-cm-author" }, th.author?.handle || "—"),
          badgeNode(th.author?.badge),
          el("span", { class: "cd-cm-dot", "aria-hidden": "true" }, "·"),
          el("span", { class: "cd-cm-time" }, fmtAgo(th.created_at)),
          th.status === "pending_review" ? el("span", { class: "cd-cm-role cd-cm-role--warn" }, t().pending) : null,
          th.status === "locked" ? el("span", { class: "cd-cm-role cd-cm-role--muted" }, t().locked) : null
        ),
        el("h3", {}, th.title),
        th.bench ? renderBenchCard(th.bench, getLang()) : null,
        renderMarkdown(th.body_md || ""),
        el(
          "div",
          { class: "cd-cm-actions" },
          el(
            "button",
            {
              type: "button",
              class: `cd-c-btn${th.upvoted ? " cd-c-btn--primary" : ""}`,
              onclick: () => toggleReaction("thread", th.id, "upvote"),
            },
            `▲ ${th.upvote_count || 0}`
          ),
          el(
            "button",
            {
              type: "button",
              class: `cd-c-btn${th.bookmarked ? " cd-c-btn--primary" : " cd-c-btn--ghost"}`,
              onclick: () => toggleReaction("thread", th.id, "bookmark"),
            },
            th.bookmarked ? t().bookmarked : t().bookmark
          ),
          th.is_author
            ? el("button", { type: "button", class: "cd-c-btn cd-c-btn--ghost", onclick: () => openEditThread(th) }, t().edit)
            : null,
          el("button", { type: "button", class: "cd-c-btn cd-c-btn--ghost", onclick: () => openReport("thread", th.id) }, t().report)
        ),
        el("div", { class: "cd-cm-count" }, t().replyCount(state.posts.length)),
        ...(nested.get(0) || []).map((p) => postNode(p, false)),
        el(
          "form",
          {
            class: "cd-cm-reply",
            onsubmit: async (e) => {
              e.preventDefault();
              if (!ensureReady()) return;
              replyErr.hidden = true;
              try {
                const body = { body_md: replyTa.value.trim() };
                if (state.parentId) body.parent_id = state.parentId;
                const r = await apiFetch(`/threads/${th.id}/posts`, { method: "POST", body });
                state.parentId = null;
                if (r.status === "pending_review") showBanner(t().held, "warn");
                await loadMeta();
                await openThread(th.id);
              } catch (ex) {
                replyErr.textContent = ex.message;
                replyErr.hidden = false;
              }
            },
          },
          el("strong", {}, th.status === "locked" ? t().lockedReply : t().reply),
          th.status === "locked" ? null : replyTa,
          replyWarn,
          replyErr,
          th.status === "locked"
            ? null
            : el("div", { class: "cd-cm-actions" }, el("button", { type: "submit", class: "cd-c-btn cd-c-btn--primary" }, t().sendReply))
        )
      )
    );
  }

  function openEditThread(th) {
    const titleIn = el("input", { class: "cd-c-input", value: th.title, maxlength: "120", required: true });
    const bodyIn = el("textarea", { class: "cd-c-textarea", rows: "8", maxlength: "12000", required: true });
    bodyIn.value = th.body_md || "";
    const errEl = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    openDialog(t().edit, [
      el(
        "form",
        {
          class: "cd-cm-form",
          onsubmit: async (e) => {
            e.preventDefault();
            try {
              await apiFetch(`/threads/${th.id}`, { method: "PATCH", body: { title: titleIn.value.trim(), body_md: bodyIn.value.trim() } });
              dialogEl.close();
              await openThread(th.id);
            } catch (ex) {
              errEl.textContent = ex.message;
              errEl.hidden = false;
            }
          },
        },
        el("label", { class: "cd-cm-label" }, t().subject, titleIn),
        el("label", { class: "cd-cm-label" }, t().body, bodyIn),
        errEl,
        el("button", { type: "submit", class: "cd-c-btn cd-c-btn--primary" }, t().saveEdit)
      ),
    ]);
  }

  function openEditPost(p) {
    const bodyIn = el("textarea", { class: "cd-c-textarea", rows: "6", maxlength: "6000", required: true });
    bodyIn.value = p.body_md || "";
    const errEl = el("div", { class: "cd-cm-banner cd-cm-banner--down", hidden: true });
    openDialog(t().edit, [
      el(
        "form",
        {
          class: "cd-cm-form",
          onsubmit: async (e) => {
            e.preventDefault();
            try {
              await apiFetch(`/posts/${p.id}`, { method: "PATCH", body: { body_md: bodyIn.value.trim() } });
              dialogEl.close();
              await openThread(state.thread.id);
            } catch (ex) {
              errEl.textContent = ex.message;
              errEl.hidden = false;
            }
          },
        },
        el("label", { class: "cd-cm-label" }, t().body, bodyIn),
        errEl,
        el("button", { type: "submit", class: "cd-c-btn cd-c-btn--primary" }, t().saveEdit)
      ),
    ]);
  }

  function redeemCard() {
    if (!state.me?.rewards_enabled) return null;
    const amt = el("input", { class: "cd-c-input", type: "number", min: "1", max: "50", value: "1" });
    const status = el("p", { class: "cd-cm-count" });
    return el(
      "section",
      { class: "cd-cm-profile" },
      el("h3", {}, t().redeem),
      el("p", { class: "cd-cm-lead" }, t().redeemLead),
      el("p", {}, t().points(state.me.points_balance || 0)),
      el(
        "form",
        {
          class: "cd-cm-form",
          onsubmit: async (e) => {
            e.preventDefault();
            try {
              const key = `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
              const r = await apiFetch("/points/redeem", {
                method: "POST",
                headers: { "Idempotency-Key": key },
                body: { deep: Number(amt.value), idempotency_key: key },
              });
              status.textContent = `${t().points(r.points_balance || 0)}`;
              await loadMe();
              paint();
            } catch (ex) {
              status.textContent = ex.message;
            }
          },
        },
        el("label", { class: "cd-cm-label" }, "Deep", amt),
        el("button", { type: "submit", class: "cd-c-btn" }, t().redeem),
        status
      )
    );
  }

  function paint(extra = {}) {
    const labels = t();
    const notes = eligibilityNotes();
    const head = el(
      "div",
      { class: "cd-cm-head" },
      el(
        "div",
        { class: "cd-cm-head_left" },
        el("h2", {}, labels.title),
        el("p", { class: "cd-cm-lead" }, labels.lead)
      ),
      el(
        "div",
        { class: "cd-cm-actions" },
        state.me?.profile
          ? el(
              "span",
              { class: "cd-cm-me" },
              `@${state.me.profile.handle}${state.me.rewards_enabled ? ` · ${labels.points(state.me.points_balance || 0)}` : ""}`
            )
          : state.me
            ? el("span", { class: "cd-cm-me" }, labels.noHandle)
            : null,
        state.me
          ? el("button", { type: "button", class: "cd-c-btn cd-c-btn--ghost", onclick: () => startProfilePage() }, state.me.profile ? labels.editProfile : labels.profileBtn)
          : el(
              "button",
              {
                type: "button",
                class: "cd-c-btn cd-c-btn--ghost",
                onclick: () => onNeedLogin(),
              },
              labels.loginBtn
            ),
        el("button", { type: "button", class: "cd-c-btn cd-c-btn--primary", onclick: () => startCompose() }, labels.newBtn)
      )
    );

    const banners = [];
    if (!state.me) banners.push(el("p", { class: "cd-cm-guestline" }, labels.guestHint));
    if (state.banner) banners.push(el("p", { class: `cd-cm-banner cd-cm-banner--${state.banner.kind}` }, state.banner.msg));
    for (const n of notes) banners.push(el("p", { class: "cd-cm-banner cd-cm-banner--warn" }, n));

    const cats = [{ slug: "all", label_zh: labels.all, label_hans: labels.all, label_en: labels.all }, ...(state.meta.categories || [])];
    const body = extra.loading
      ? el("div", { class: "cd-cm-loading" }, labels.loading)
      : state.mode === "compose"
        ? composerView()
        : state.mode === "profile"
          ? profileView()
          : state.mode === "thread"
            ? threadView()
            : listView();

    const mainNode =
      state.mode === "list"
        ? el(
            "div",
            { class: "cd-cm-layout" },
            el(
              "aside",
              { class: "cd-cm-rail", "aria-label": labels.catsGroup },
              el(
                "nav",
                { class: "cd-cm-navgroup", "aria-label": labels.viewsGroup },
                el("div", { class: "cd-cm-navlabel" }, labels.viewsGroup),
                [
                  ["all", labels.viewAll],
                  ["mine", labels.viewMine],
                  ["saved", labels.viewSaved],
                ].map(([id, label]) =>
                  el(
                    "button",
                    {
                      type: "button",
                      "aria-current": state.view === id ? "true" : undefined,
                      class: `cd-cm-navitem${state.view === id ? " is-on" : ""}`,
                      onclick: () => {
                        if ((id === "mine" || id === "saved") && !state.me) {
                          needLogin();
                          return;
                        }
                        state.view = id;
                        state.page = 1;
                        loadList();
                      },
                    },
                    el("span", {}, label)
                  )
                )
              ),
              el(
                "nav",
                { class: "cd-cm-navgroup", "aria-label": labels.catsGroup },
                el("div", { class: "cd-cm-navlabel" }, labels.catsGroup),
                cats.map((c) =>
                  el(
                    "button",
                    {
                      type: "button",
                      "aria-current": state.category === c.slug ? "true" : undefined,
                      class: `cd-cm-navitem${state.category === c.slug ? " is-on" : ""}`,
                      onclick: () => {
                        state.category = c.slug;
                        state.page = 1;
                        loadList();
                      },
                    },
                    el("span", {}, catLabel(c))
                  )
                )
              )
            ),
            el(
              "div",
              { class: "cd-cm-feed" },
              el(
                "div",
                { class: "cd-cm-bar" },
                el(
                  "div",
                  { class: "cd-cm-searchwrap" },
                  el("span", { class: "cd-cm-searchicon", "aria-hidden": "true" }, searchIcon()),
                  el("input", {
                    class: "cd-c-input cd-cm-search",
                    type: "search",
                    value: state.q,
                    placeholder: labels.search,
                    "aria-label": labels.search,
                    autocomplete: "off",
                    oninput: (e) => {
                      clearTimeout(searchTimer);
                      const v = e.target.value;
                      searchTimer = setTimeout(() => {
                        state.q = v;
                        state.page = 1;
                        loadList();
                      }, 240);
                    },
                  })
                ),
                el(
                  "div",
                  { class: "cd-cm-bar_right" },
                  el("span", { class: "cd-cm-total" }, labels.threads(state.total || state.meta.counts?.threads || 0)),
                  el(
                    "select",
                    {
                      class: "cd-c-select cd-cm-sort",
                      "aria-label": labels.sortActive,
                      onchange: (e) => {
                        state.sort = e.target.value;
                        state.page = 1;
                        loadList();
                      },
                    },
                    el("option", { value: "active", selected: state.sort === "active" }, labels.sortActive),
                    el("option", { value: "top", selected: state.sort === "top" }, labels.sortTop),
                    el("option", { value: "recent", selected: state.sort === "recent" }, labels.sortRecent)
                  )
                )
              ),
              state.tag
                ? el(
                    "div",
                    { class: "cd-cm-activefilter" },
                    el("span", {}, labels.tagFilter(state.tag)),
                    el(
                      "button",
                      {
                        type: "button",
                        class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost",
                        onclick: () => {
                          state.tag = "";
                          loadList();
                        },
                      },
                      labels.clearTag
                    )
                  )
                : null,
              body
            )
          )
        : body;

    const viewKey = `${state.mode}|${state.thread?.id || ""}`;
    const viewChanged = viewKey !== lastViewKey;
    lastViewKey = viewKey;
    if (viewChanged && mainNode?.classList) {
      mainNode.classList.add("is-view-enter");
      setTimeout(() => mainNode.classList.remove("is-view-enter"), 280);
    }
    shell.replaceChildren(...[head, ...banners, mainNode, redeemCard()].filter(Boolean));
  }

  async function boot() {
    paint({ loading: true });
    await loadMeta();
    await loadMe();
    const parsed = parseCommunityHash();
    if (parsed.threadId) await openThread(parsed.threadId);
    else await loadList();
  }

  boot();

  return {
    refresh() {
      if (disposed) return;
      if (state.mode === "thread" && state.thread) return openThread(state.thread.id);
      if (state.mode === "list") return loadList();
      paint();
    },
    openFromHash() {
      if (disposed) return;
      const parsed = parseCommunityHash();
      if (parsed.threadId) return openThread(parsed.threadId);
      if (state.mode !== "compose" && state.mode !== "profile") return loadList();
    },
    destroy() {
      disposed = true;
      clearTimeout(searchTimer);
      try {
        dialogEl.close();
      } catch {
        /* ignore */
      }
      root.replaceChildren();
    },
  };
}

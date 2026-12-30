/**
 * Public /community/ forum page controller.
 * Strict pseudonymous display (handles only — never emails/keys/account IDs).
 * ZERO innerHTML with user content — uses safe-render.js pure DOM builders.
 */
import { el, renderBenchCard, renderMarkdown } from "./safe-render.js?v=cm-01";

const SECRET_RE = /\bsk-[A-Za-z0-9_-]{16,}|\bBearer\s+[A-Za-z0-9._-]{20,}|\bnap_[A-Za-z0-9_-]{16,}|\bcdmcp_[A-Za-z0-9_-]{16,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i;

const catsEl = document.getElementById("cmCats");
const sortEl = document.getElementById("cmSort");
const searchEl = document.getElementById("cmSearch");
const viewEl = document.getElementById("cmView");
const toolbarEl = document.getElementById("cmToolbar");
const bannerEl = document.getElementById("cmBanner");
const meBadgeEl = document.getElementById("cmMeBadge");
const profileBtn = document.getElementById("cmProfileBtn");
const newBtn = document.getElementById("cmNewBtn");
const dialogEl = document.getElementById("cmDialog");

let state = {
  meta: { categories: [], read_only: false, rewards_enabled: false },
  me: null,
  category: "all",
  sort: "active",
  q: "",
  page: 1,
  activeThreadId: null,
};

function getLang() {
  try {
    const s = localStorage.getItem("cachedeep-lang");
    if (s === "zh-Hant" || s === "zh-Hans" || s === "en") return s;
  } catch {
    /* ignore */
  }
  return "zh-Hant";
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
  if (sec < 60) return "剛剛";
  if (sec < 3600) return `${Math.floor(sec / 60)} 分鐘前`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小時前`;
  return `${Math.floor(sec / 86400)} 天前`;
}

async function apiFetch(path, opts = {}) {
  const res = await fetch(`/api/community${path}`, {
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...opts.headers,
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

function showBanner(msg, isWarn = true) {
  bannerEl.replaceChildren(msg ? el("div", { class: isWarn ? "cd-cm-note" : "cd-cm-warn", style: { marginTop: "14px" } }, msg) : "");
}

function openDialog(title, contentNodes) {
  dialogEl.replaceChildren(
    el(
      "div",
      { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" } },
      el("h2", { style: { fontFamily: "var(--font-display)", fontSize: "1.2rem" } }, title),
      el("button", { type: "button", class: "cd-cm-btn cd-cm-btn--sm", onclick: () => dialogEl.close() }, "關閉")
    ),
    ...contentNodes
  );
  dialogEl.showModal();
}

function openProfileDialog(onDone) {
  const cur = state.me?.profile;
  const handleInput = el("input", { class: "cd-cm-input", value: cur?.handle || "", maxlength: "24", required: true, placeholder: "例如：dev_kyle（不可含 @ 或金鑰前綴）" });
  const bioInput = el("input", { class: "cd-cm-input", value: cur?.bio || "", maxlength: "160", placeholder: "選填：簡短介紹你的開發工具或關注方向" });
  const errEl = el("div", { class: "cd-cm-warn", hidden: true });
  const submitBtn = el("button", { type: "submit", class: "cd-cm-btn cd-cm-btn--primary" }, "儲存公開暱稱");

  const form = el(
    "form",
    {
      class: "cd-cm-form",
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        submitBtn.disabled = true;
        try {
          const r = await apiFetch("/me/profile", { method: "PUT", body: { handle: handleInput.value.trim(), bio: bioInput.value.trim() } });
          state.me.profile = r.profile;
          renderMe();
          dialogEl.close();
          if (onDone) onDone();
        } catch (ex) {
          errEl.textContent = ex.message;
          errEl.hidden = false;
        } finally {
          submitBtn.disabled = false;
        }
      },
    },
    el("p", { style: { fontSize: "13px", color: "var(--ink-2)" } }, "討論區僅顯示你的匿名暱稱，絕不公開電郵、帳號 ID 或 API 金鑰。暱稱每 30 天可更改一次。"),
    el("label", { class: "cd-cm-label" }, "公開暱稱（3–24 字元）", handleInput),
    el("label", { class: "cd-cm-label" }, "簡介（選填，最多 160 字）", bioInput),
    errEl,
    el("div", { style: { display: "flex", justifyContent: "flex-end", gap: "8px" } }, submitBtn)
  );
  openDialog("設定社群公開暱稱", [form]);
}

function ensureSignedInAndProfile(next) {
  if (!state.me) {
    openDialog("需要登入控制台", [
      el("p", { style: { marginTop: "12px", color: "var(--ink-2)", fontSize: "14px" } }, "瀏覽與搜尋無需登入；發表討論、回覆、按讚與檢舉需先登入 CacheDeep 控制台帳號。"),
      el("div", { style: { marginTop: "16px", display: "flex", justifyContent: "flex-end", gap: "8px" } }, el("a", { class: "cd-cm-btn cd-cm-btn--primary", href: "/console/?next=/community/" }, "前往登入 →")),
    ]);
    return false;
  }
  if (!state.me.profile) {
    openProfileDialog(next);
    return false;
  }
  return true;
}

function openComposer() {
  if (!ensureSignedInAndProfile(openComposer)) return;
  const catSel = el(
    "select",
    { class: "cd-cm-select" },
    state.meta.categories.filter((c) => !c.staff_only).map((c) => el("option", { value: c.slug }, catLabel(c)))
  );
  const titleIn = el("input", { class: "cd-cm-input", maxlength: "120", required: true, placeholder: "標題（4–120 字）" });
  const tagsIn = el("input", { class: "cd-cm-input", placeholder: "標籤，以逗號分隔（最多 3 個，如 cursor,ttft）" });
  const bodyIn = el("textarea", { class: "cd-cm-textarea", rows: "8", maxlength: "12000", required: true, placeholder: "支援簡潔 Markdown：標題、清單、程式碼區塊與 https:// 連結。\n切勿貼上 sk- 金鑰、Bearer Token 或私人電郵。" });
  const warnEl = el("div", { class: "cd-cm-warn", hidden: true });
  const previewWrap = el("div", { style: { border: "1px solid var(--line)", padding: "14px", background: "var(--bg)" }, hidden: true });
  const bModel = el("select", { class: "cd-cm-select" }, el("option", { value: "" }, "不附加基準卡片"), el("option", { value: "deepseek-v4.1-flash" }, "deepseek-v4.1-flash"), el("option", { value: "kimi-k3.2-flash" }, "kimi-k3.2-flash"), el("option", { value: "other" }, "other"));
  const bTool = el("input", { class: "cd-cm-input", maxlength: "40", placeholder: "工具（例：Cursor / OpenCode）" });
  const bTtft = el("input", { class: "cd-cm-input", type: "number", min: "1", max: "300000", placeholder: "TTFT (ms)" });
  const bTps = el("input", { class: "cd-cm-input", type: "number", step: "0.1", min: "0.1", max: "2000", placeholder: "速度 (tok/s)" });
  const bHit = el("input", { class: "cd-cm-input", type: "number", step: "0.1", min: "0", max: "100", placeholder: "快取命中率 (%)" });
  const bWin = el("select", { class: "cd-cm-select" }, el("option", { value: "" }, "時段"), el("option", { value: "off_peak" }, "離峰"), el("option", { value: "peak" }, "高峰"), el("option", { value: "flat" }, "全日平價"));
  const errEl = el("div", { class: "cd-cm-warn", hidden: true });
  const submitBtn = el("button", { type: "submit", class: "cd-cm-btn cd-cm-btn--primary" }, "發布討論");

  const checkSecret = () => {
    const leak = SECRET_RE.test(`${titleIn.value}\n${bodyIn.value}`);
    warnEl.textContent = "偵測到疑似 API 金鑰、Token 或電郵地址！系統禁止發布機密資訊，請移除後再送出。";
    warnEl.hidden = !leak;
  };
  titleIn.addEventListener("input", checkSecret);
  bodyIn.addEventListener("input", checkSecret);

  const previewBtn = el(
    "button",
    {
      type: "button",
      class: "cd-cm-btn cd-cm-btn--sm",
      onclick: () => {
        if (previewWrap.hidden) {
          previewWrap.replaceChildren(renderMarkdown(bodyIn.value));
          previewWrap.hidden = false;
          previewBtn.textContent = "隱藏預覽";
        } else {
          previewWrap.hidden = true;
          previewBtn.textContent = "Markdown 預覽";
        }
      },
    },
    "Markdown 預覽"
  );

  const form = el(
    "form",
    {
      class: "cd-cm-form",
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        submitBtn.disabled = true;
        const payload = {
          category: catSel.value,
          title: titleIn.value.trim(),
          body_md: bodyIn.value.trim(),
          tags: tagsIn.value.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 3),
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
          dialogEl.close();
          if (r.status === "pending_review") {
            showBanner("貼文已送出，因含較多連結或新帳號冷卻規則，將由管理員審核後公開。", true);
          } else {
            showBanner("");
          }
          openThread(r.thread.id);
        } catch (ex) {
          errEl.textContent = ex.message;
          errEl.hidden = false;
        } finally {
          submitBtn.disabled = false;
        }
      },
    },
    el("div", { class: "cd-cm-grid2" }, el("label", { class: "cd-cm-label" }, "分類", catSel), el("label", { class: "cd-cm-label" }, "標籤（選填）", tagsIn)),
    el("label", { class: "cd-cm-label" }, "標題", titleIn),
    el("label", { class: "cd-cm-label" }, "內文（純文字／安全 Markdown）", bodyIn),
    warnEl,
    el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, previewBtn, el("span", { style: { fontSize: "11px", color: "var(--ink-3)", fontFamily: "var(--font-mono)" } }, "不允許原始 HTML / 外鏈圖片")),
    previewWrap,
    el(
      "details",
      { style: { border: "1px solid var(--line)", padding: "10px 12px" } },
      el("summary", { style: { cursor: "pointer", fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--ink-2)" } }, "附加結構化實測數據（選填）"),
      el("div", { class: "cd-cm-grid2", style: { marginTop: "10px" } }, bModel, bTool, bTtft, bTps, bHit, bWin)
    ),
    errEl,
    el("div", { style: { display: "flex", justifyContent: "flex-end", gap: "8px" } }, submitBtn)
  );
  openDialog("發表新討論", [form]);
}

function openReportDialog(targetType, targetId) {
  if (!ensureSignedInAndProfile(() => openReportDialog(targetType, targetId))) return;
  const reason = el(
    "select",
    { class: "cd-cm-select" },
    el("option", { value: "ad_spam" }, "廣告／垃圾訊息／返傭推廣"),
    el("option", { value: "scam_phishing" }, "詐騙或釣魚連結"),
    el("option", { value: "secret_leak" }, "疑似外洩金鑰或個人隱私"),
    el("option", { value: "abuse" }, "人身攻擊或惡意騷擾"),
    el("option", { value: "other" }, "其他違規")
  );
  const note = el("textarea", { class: "cd-cm-textarea", rows: "3", maxlength: "300", placeholder: "補充說明（選填）" });
  const errEl = el("div", { class: "cd-cm-warn", hidden: true });
  const form = el(
    "form",
    {
      class: "cd-cm-form",
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const r = await apiFetch("/reports", { method: "POST", body: { target_type: targetType, target_id: targetId, reason: reason.value, note: note.value.trim() } });
          dialogEl.close();
          showBanner(r.autoHidden ? "感謝回報，此內容已達自動暫隱門檻，等待管理員複審。" : "已收到你的檢舉，管理員將儘速審查。", true);
          if (state.activeThreadId && r.autoHidden && targetType === "thread") {
            state.activeThreadId = null;
            loadList();
          }
        } catch (ex) {
          errEl.textContent = ex.message;
          errEl.hidden = false;
        }
      },
    },
    el("label", { class: "cd-cm-label" }, "檢舉原因", reason),
    el("label", { class: "cd-cm-label" }, "備註", note),
    errEl,
    el("div", { style: { display: "flex", justifyContent: "flex-end" } }, el("button", { type: "submit", class: "cd-cm-btn cd-cm-btn--primary" }, "送出檢舉"))
  );
  openDialog("檢舉違規內容", [form]);
}

function renderMe() {
  if (!state.me) {
    meBadgeEl.textContent = "";
    profileBtn.hidden = true;
    return;
  }
  profileBtn.hidden = false;
  if (state.me.profile) {
    const pts = state.me.rewards_enabled ? ` · ${state.me.points_balance} pts` : "";
    meBadgeEl.textContent = `@${state.me.profile.handle}${pts}`;
    profileBtn.textContent = "編輯暱稱";
  } else {
    meBadgeEl.textContent = "尚未設定公開暱稱";
    profileBtn.textContent = "設定暱稱";
  }
}

function renderCats() {
  const all = [{ slug: "all", label_zh: "全部", label_hans: "全部", label_en: "All" }, ...state.meta.categories];
  catsEl.replaceChildren(
    ...all.map((c) =>
      el(
        "button",
        {
          type: "button",
          class: `cd-cm-pill${state.category === c.slug ? " is-on" : ""}`,
          onclick: () => {
            state.category = c.slug;
            state.page = 1;
            state.activeThreadId = null;
            renderCats();
            loadList();
          },
        },
        catLabel(c)
      )
    )
  );
}

function badgeNode(badge) {
  if (!badge) return null;
  const label = badge === "staff" ? "官方團隊" : badge === "verified_bench" ? "實測認證" : badge;
  return el("span", { class: `cd-cm-badge cd-cm-badge--${badge}` }, label);
}

function miniBench(bench) {
  if (!bench) return null;
  const parts = [];
  if (bench.ttft_ms != null) parts.push(`TTFT ${bench.ttft_ms}ms`);
  if (bench.tps != null) parts.push(`${bench.tps} tok/s`);
  if (bench.cache_hit_pct != null) parts.push(`Cache ${bench.cache_hit_pct}%`);
  return parts.length ? el("span", { class: "cd-cm-bench-mini" }, parts.join(" · ")) : null;
}

async function toggleReaction(targetType, targetId, btn, countEl) {
  if (!ensureSignedInAndProfile(() => toggleReaction(targetType, targetId, btn, countEl))) return;
  try {
    const r = await apiFetch("/reactions", { method: "POST", body: { target_type: targetType, target_id: targetId, kind: "upvote" } });
    btn.classList.toggle("is-on", r.active);
    countEl.textContent = String(r.upvote_count);
  } catch (ex) {
    showBanner(ex.message, true);
  }
}

async function loadList() {
  toolbarEl.hidden = false;
  const qs = new URLSearchParams({ sort: state.sort, page: String(state.page), limit: "20" });
  if (state.category !== "all") qs.set("category", state.category);
  if (state.q.trim()) qs.set("q", state.q.trim());
  try {
    const data = await apiFetch(`/threads?${qs.toString()}`);
    if (!data.items.length) {
      viewEl.replaceChildren(el("div", { class: "cd-cm-empty" }, "目前尚無討論，歡迎成為第一位分享實測或技巧的開發者。"));
      return;
    }
    const catMap = new Map(state.meta.categories.map((c) => [c.slug, catLabel(c)]));
    viewEl.replaceChildren(
      el(
        "div",
        { class: "cd-cm-list" },
        data.items.map((t) => {
          const countEl = el("span", {}, String(t.upvote_count));
          const voteBtn = el("button", { type: "button", class: `cd-cm-vote${t.upvoted ? " is-on" : ""}`, "aria-label": "讚", onclick: () => toggleReaction("thread", t.id, voteBtn, countEl) }, el("span", {}, "▲"), countEl);
          return el(
            "article",
            { class: `cd-cm-row${t.pinned ? " is-pinned" : ""}` },
            voteBtn,
            el(
              "div",
              {},
              el("button", { type: "button", class: "cd-cm-row-title", onclick: () => openThread(t.id) }, t.pinned ? "置頂 · " : "", t.title),
              el("p", { class: "cd-cm-row-excerpt" }, t.excerpt),
              el(
                "div",
                { class: "cd-cm-meta" },
                el("span", {}, catMap.get(t.category) || t.category),
                el("span", {}, `@${t.author.handle}`),
                badgeNode(t.author.badge),
                miniBench(t.bench),
                t.accepted_post_id ? el("span", { style: { color: "var(--ok)" } }, "✓ 已採納解答") : null,
                el("span", {}, fmtAgo(t.last_activity_at))
              )
            ),
            el("div", { class: "cd-cm-row-stat cd-cm-meta", style: { marginTop: "0" } }, el("span", {}, `${t.reply_count} 回覆`))
          );
        })
      )
    );
  } catch {
    viewEl.replaceChildren(el("div", { class: "cd-cm-empty" }, "暫時無法載入討論列表。"));
  }
}

async function openThread(id) {
  state.activeThreadId = id;
  toolbarEl.hidden = true;
  history.replaceState(null, "", `/community/#t-${id}`);
  try {
    const data = await apiFetch(`/threads/${id}`);
    const t = data.thread;
    const tCount = el("span", {}, String(t.upvote_count));
    const tVote = el("button", { type: "button", class: `cd-cm-btn cd-cm-btn--sm${t.upvoted ? " cd-cm-btn--primary" : ""}`, onclick: () => toggleReaction("thread", t.id, tVote, tCount) }, "▲ ", tCount);

    const replyTa = el("textarea", { class: "cd-cm-textarea", rows: "4", maxlength: "6000", placeholder: "寫下你的補充、實測數據或解決方法（支援安全 Markdown，禁止金鑰與廣告）…" });
    const replyWarn = el("div", { class: "cd-cm-warn", hidden: true });
    replyTa.addEventListener("input", () => {
      replyWarn.textContent = "偵測到疑似 API 金鑰、Token 或電郵地址，請移除後再送出。";
      replyWarn.hidden = !SECRET_RE.test(replyTa.value);
    });
    const replyErr = el("div", { class: "cd-cm-warn", hidden: true });

    const replyForm = el(
      "form",
      {
        class: "cd-cm-reply-box",
        onsubmit: async (e) => {
          e.preventDefault();
          if (!ensureSignedInAndProfile()) return;
          replyErr.hidden = true;
          try {
            const r = await apiFetch(`/threads/${t.id}/posts`, { method: "POST", body: { body_md: replyTa.value.trim() } });
            if (r.status === "pending_review") showBanner("回覆已送出，等待管理員審核後公開。", true);
            openThread(t.id);
          } catch (ex) {
            replyErr.textContent = ex.message;
            replyErr.hidden = false;
          }
        },
      },
      el("strong", { style: { fontFamily: "var(--font-mono)", fontSize: "12px" } }, t.status === "locked" ? "此討論已鎖定" : "發表回覆"),
      t.status === "locked" ? null : replyTa,
      replyWarn,
      replyErr,
      t.status === "locked" ? null : el("div", { style: { display: "flex", justifyContent: "flex-end" } }, el("button", { type: "submit", class: "cd-cm-btn cd-cm-btn--primary cd-cm-btn--sm" }, "送出回覆"))
    );

    viewEl.replaceChildren(
      el(
        "div",
        { style: { marginBottom: "14px" } },
        el("button", { type: "button", class: "cd-cm-btn cd-cm-btn--sm", onclick: () => { state.activeThreadId = null; history.replaceState(null, "", "/community/"); loadList(); } }, "← 返回討論列表")
      ),
      el(
        "article",
        { class: "cd-cm-detail" },
        el("div", { class: "cd-cm-meta", style: { marginTop: "0" } }, el("span", {}, `@${t.author.handle}`), badgeNode(t.author.badge), el("span", {}, fmtAgo(t.created_at)), t.status === "pending_review" ? el("span", { class: "cd-cm-badge", style: { color: "var(--warn)", borderColor: "var(--warn)" } }, "審核中") : null),
        el("h2", { style: { fontFamily: "var(--font-display)", fontSize: "clamp(1.3rem, 2.5vw, 1.7rem)", fontWeight: "500" } }, t.title),
        t.bench ? renderBenchCard(t.bench, getLang()) : null,
        renderMarkdown(t.body_md),
        el(
          "div",
          { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
          tVote,
          el("button", { type: "button", class: "cd-cm-btn cd-cm-btn--sm", onclick: () => openReportDialog("thread", t.id) }, "檢舉")
        ),
        el("div", { style: { fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--ink-3)", paddingTop: "8px" } }, `${data.posts.length} 則回覆`),
        ...data.posts.map((p) => {
          const accepted = t.accepted_post_id === p.id;
          const pCount = el("span", {}, String(p.upvote_count));
          const pVote = el("button", { type: "button", class: `cd-cm-btn cd-cm-btn--sm${p.upvoted ? " cd-cm-btn--primary" : ""}`, onclick: () => toggleReaction("post", p.id, pVote, pCount) }, "▲ ", pCount);
          return el(
            "div",
            { class: `cd-cm-post${accepted ? " is-accepted" : ""}${p.is_helpful ? " is-helpful" : ""}` },
            el("div", { class: "cd-cm-meta", style: { marginTop: "0" } }, el("span", {}, `@${p.author.handle}`), badgeNode(p.author.badge), accepted ? el("span", { style: { color: "var(--ok)" } }, "✓ 已採納解答") : null, p.is_helpful ? el("span", { style: { color: "var(--ok)" } }, "★ 官方精選") : null, el("span", {}, fmtAgo(p.created_at))),
            renderMarkdown(p.body_md),
            el(
              "div",
              { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
              pVote,
              t.is_author && !p.is_author && !accepted
                ? el("button", { type: "button", class: "cd-cm-btn cd-cm-btn--sm", onclick: async () => { await apiFetch(`/threads/${t.id}/accept`, { method: "POST", body: { post_id: p.id } }); openThread(t.id); } }, "採納為解答")
                : null,
              el("button", { type: "button", class: "cd-cm-btn cd-cm-btn--sm", onclick: () => openReportDialog("post", p.id) }, "檢舉")
            )
          );
        }),
        replyForm
      )
    );
  } catch {
    viewEl.replaceChildren(el("div", { class: "cd-cm-empty" }, "找不到此討論，或該內容已被隱藏。"));
  }
}

profileBtn.addEventListener("click", () => openProfileDialog());
newBtn.addEventListener("click", openComposer);
sortEl.addEventListener("change", () => {
  state.sort = sortEl.value;
  state.page = 1;
  loadList();
});
let searchTimer = null;
searchEl.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = searchEl.value;
    state.page = 1;
    loadList();
  }, 240);
});

async function boot() {
  try {
    state.meta = await apiFetch("/meta");
  } catch {
    /* keep defaults */
  }
  try {
    state.me = await apiFetch("/me");
  } catch {
    state.me = null;
  }
  if (state.meta.read_only) showBanner("討論區目前為唯讀維護模式，可瀏覽歷史討論但暫時無法發文或回覆。", true);
  renderMe();
  renderCats();
  const m = /^#t-(\d+)$/.exec(location.hash);
  if (m) await openThread(Number(m[1]));
  else await loadList();
}
boot();

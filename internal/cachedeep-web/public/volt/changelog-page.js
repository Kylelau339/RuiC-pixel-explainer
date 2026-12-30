/**
 * Public /changelog/ page controller.
 * Fetches /api/changelog and renders strictly via safe pure-DOM helpers.
 */
import { el, renderChart, renderMarkdown, safeHref } from "./safe-render.js?v=cl-01";

const CAT_LABELS = {
  all: { "zh-Hant": "全部", "zh-Hans": "全部", en: "All" },
  models: { "zh-Hant": "模型", "zh-Hans": "模型", en: "Models" },
  pricing: { "zh-Hant": "定價", "zh-Hans": "定价", en: "Pricing" },
  features: { "zh-Hant": "功能", "zh-Hans": "功能", en: "Features" },
  reliability: { "zh-Hant": "穩定性", "zh-Hans": "稳定性", en: "Reliability" },
  fixes: { "zh-Hant": "修復", "zh-Hans": "修复", en: "Fixes" },
};

const UI_COPY = {
  "zh-Hant": {
    heading: "更新日誌",
    sub: "公開模型升級、價格調整、新功能上線、穩定性改善與問題修復的完整時間軸。",
    search: "搜尋更新、版本或關鍵字…",
    empty: "目前沒有符合條件的更新紀錄。",
    fail: "暫時無法載入更新紀錄，請稍後重試。",
    pinned: "置頂",
    copyLink: "複製連結",
    copied: "已複製",
    prev: "上一頁",
    next: "下一頁",
  },
  "zh-Hans": {
    heading: "更新日志",
    sub: "公开模型升级、价格调整、新功能上线、稳定性改善与问题修复的完整时间轴。",
    search: "搜索更新、版本或关键字…",
    empty: "目前没有符合条件的更新记录。",
    fail: "暂时无法加载更新记录，请稍后重试。",
    pinned: "置顶",
    copyLink: "复制链接",
    copied: "已复制",
    prev: "上一页",
    next: "下一页",
  },
  en: {
    heading: "Changelog",
    sub: "Timeline of public model updates, pricing changes, features, reliability improvements, and fixes.",
    search: "Search updates, versions, or keywords…",
    empty: "No updates match your filters yet.",
    fail: "Could not load changelog right now. Please try again later.",
    pinned: "PINNED",
    copyLink: "Copy link",
    copied: "Copied",
    prev: "Prev",
    next: "Next",
  },
};

const listEl = document.getElementById("clList");
const filtersEl = document.getElementById("clFilters");
const searchEl = document.getElementById("clSearch");
const pagerEl = document.getElementById("clPager");
const headingEl = document.getElementById("clHeading");
const subEl = document.getElementById("clSub");

let state = { category: "all", q: "", page: 1, limit: 15, total: 0, items: [] };

function getLang() {
  try {
    const s = localStorage.getItem("cachedeep-lang");
    if (s === "zh-Hant" || s === "zh-Hans" || s === "en") return s;
  } catch {
    /* ignore */
  }
  return "zh-Hant";
}

function pick(entry, field, lang) {
  const zh = entry[`${field}_zh`] || "";
  const hans = entry[`${field}_hans`] || "";
  const en = entry[`${field}_en`] || "";
  if (lang === "en") return en || zh;
  if (lang === "zh-Hans") return hans || zh || en;
  return zh || en;
}

function fmtDate(ms) {
  if (!ms) return "—";
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Hong_Kong", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

function renderFilters() {
  const lang = getLang();
  filtersEl.replaceChildren(
    ...Object.entries(CAT_LABELS).map(([k, labels]) =>
      el(
        "button",
        {
          type: "button",
          class: `cd-cl-pill${state.category === k ? " is-on" : ""}`,
          "aria-pressed": String(state.category === k),
          onclick: () => {
            state.category = k;
            state.page = 1;
            renderFilters();
            load();
          },
        },
        labels[lang] || labels["zh-Hant"]
      )
    )
  );
}

function renderList() {
  const lang = getLang();
  const copy = UI_COPY[lang] || UI_COPY["zh-Hant"];
  if (headingEl) headingEl.textContent = copy.heading;
  if (subEl) subEl.textContent = copy.sub;
  if (searchEl) searchEl.placeholder = copy.search;

  if (!state.items.length) {
    listEl.replaceChildren(el("div", { class: "cd-cl-empty" }, copy.empty));
    pagerEl.hidden = true;
    return;
  }

  listEl.replaceChildren(
    ...state.items.map((entry) => {
      const catLabel = CAT_LABELS[entry.category]?.[lang] || entry.category;
      const ctaHref = safeHref(entry.cta_url);
      const copyBtn = el(
        "button",
        {
          type: "button",
          class: "cd-cl-link-btn",
          onclick: async () => {
            const url = `${location.origin}/changelog/#${encodeURIComponent(entry.slug)}`;
            try {
              await navigator.clipboard.writeText(url);
            } catch {
              /* ignore */
            }
            copyBtn.textContent = copy.copied;
            setTimeout(() => {
              copyBtn.textContent = copy.copyLink;
            }, 1400);
          },
        },
        copy.copyLink
      );

      return el(
        "article",
        { class: `cd-cl-card${entry.pinned ? " is-pinned" : ""}`, id: entry.slug },
        el(
          "div",
          { class: "cd-cl-meta" },
          el("time", { datetime: entry.published_at ? new Date(entry.published_at).toISOString() : "" }, fmtDate(entry.published_at)),
          el("span", { class: `cd-cl-cat cd-cl-cat--${entry.category}` }, catLabel),
          entry.version_tag ? el("span", {}, entry.version_tag) : null,
          entry.pinned ? el("span", { class: "cd-cl-pin" }, `● ${copy.pinned}`) : null
        ),
        el("h2", {}, pick(entry, "title", lang)),
        el("p", { class: "cd-cl-summary" }, pick(entry, "summary", lang)),
        Array.isArray(entry.highlights) && entry.highlights.length
          ? el(
              "div",
              { class: "cd-cl-chips" },
              entry.highlights.map((chip) =>
                el("span", { class: `cd-cl-chip is-${chip.tone || "ink"}` }, el("span", { style: { color: "var(--ink-3)" } }, chip.label), el("b", {}, chip.value))
              )
            )
          : null,
        entry.chart ? renderChart(entry.chart, lang) : null,
        renderMarkdown(pick(entry, "body_md", lang)),
        el(
          "div",
          { class: "cd-cl-foot" },
          ctaHref && entry.cta_label ? el("a", { class: "cd-cl-cta", href: ctaHref }, `${entry.cta_label} →`) : el("span"),
          copyBtn
        )
      );
    })
  );

  const pages = Math.max(1, Math.ceil(state.total / state.limit));
  if (pages > 1) {
    pagerEl.hidden = false;
    pagerEl.replaceChildren(
      el(
        "button",
        {
          type: "button",
          class: "cd-cl-pill",
          disabled: state.page <= 1,
          onclick: () => {
            state.page -= 1;
            load();
            window.scrollTo({ top: 0, behavior: "smooth" });
          },
        },
        copy.prev
      ),
      el("span", {}, `${state.page} / ${pages}`),
      el(
        "button",
        {
          type: "button",
          class: "cd-cl-pill",
          disabled: state.page >= pages,
          onclick: () => {
            state.page += 1;
            load();
            window.scrollTo({ top: 0, behavior: "smooth" });
          },
        },
        copy.next
      )
    );
  } else {
    pagerEl.hidden = true;
  }

  if (location.hash) {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function load() {
  const qs = new URLSearchParams({
    page: String(state.page),
    limit: String(state.limit),
    lang: getLang(),
  });
  if (state.category !== "all") qs.set("category", state.category);
  if (state.q.trim()) qs.set("q", state.q.trim());
  try {
    const res = await fetch(`/api/changelog?${qs.toString()}`, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.total = data.total || 0;
    state.items = Array.isArray(data.items) ? data.items : [];
    renderList();
  } catch {
    const copy = UI_COPY[getLang()] || UI_COPY["zh-Hant"];
    listEl.replaceChildren(el("div", { class: "cd-cl-empty" }, copy.fail));
    pagerEl.hidden = true;
  }
}

let timer = null;
searchEl?.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    state.q = searchEl.value;
    state.page = 1;
    load();
  }, 240);
});

document.querySelectorAll("[data-cd-lang]").forEach((btn) => {
  btn.addEventListener("click", () => {
    setTimeout(() => {
      renderFilters();
      renderList();
    }, 30);
  });
});

renderFilters();
load();

/**
 * Standalone ES module for CacheDeep `/console/`:
 * - `#dash` Saved vs Official Proof Card (`mountSavingsProofCard`)
 * - `#usage` Ultra-detailed Usage, Cost & Savings Workbench (`mountUsageWorkbench`)
 *
 * Security: pure DOM creation (`createElement` / `textContent`), zero `innerHTML`.
 * Talks strictly to same-origin `/api/pay/usage/*` (cookie `cd_pay_session`).
 */

const COPY = {
  "zh-Hant": {
    proofTitle: "較官方節省驗證",
    proofKicker: "較官方節省",
    savedOfficial: "對比 DeepSeek 官方同窗口價已省",
    savedCache: "快取命中額外省下",
    hitRate: "真實快取命中率",
    promoSaved: "快取命中永久免費省下",
    officialRow: "官方同窗口",
    oursRow: "CacheDeep 實付",
    miss: "未命中輸入",
    hit: "快取命中",
    out: "輸出",
    passNote: "通行證抵扣 {n} 筆（{d} Deep 等值不計現金）",
    windowNote: "高峰 {p} 筆 · 離峰 {o} 筆（含中國法定節假日與調休）",
    kimiNote: "兩款模型獨立計價；deepseek-v4.1-flash 離峰為官方高峰價 0.25×、高峰為 0.5×，快取命中輸入永久 $0（0×）；kimi-k3.2-flash 僅計入快取命中節省，不計入官方折扣宣稱。",
    today: "今日",
    d7: "7 日",
    d30: "30 日",
    d90: "90 日",
    custom: "自訂",
    apply: "套用",
    allModels: "全部模型",
    allKeys: "全部金鑰",
    allCache: "全部快取",
    cacheHit: "僅命中",
    cacheMiss: "僅未命中",
    exportCsv: "匯出 CSV",
    tabDay: "按日",
    tabModel: "按模型",
    tabKey: "按 API 金鑰",
    tabReq: "逐筆明細",
    colDay: "日期 (UTC+8)",
    colModel: "模型",
    colKey: "API 金鑰",
    colWhen: "時間",
    colReqs: "呼叫",
    colTokens: "Tokens (未命中 / 命中 / 輸出)",
    colMissTok: "未命中",
    colHitTok: "命中",
    colOutTok: "輸出",
    colMissCost: "未命中費用",
    colHitCost: "命中費用",
    colOutCost: "輸出費用",
    colTotal: "實付",
    colSaved: "省下",
    hitFree: "免費",
    hitFreeHint: "快取命中輸入不計費",
    hitFreeNote: "命中免費",
    tableNote: "快取命中輸入不計費，命中費用顯示為免費。省下緊接實付，為對比官方同窗口價的節省。",
    chartHitFree: "命中（免費）",
    chartHitPaid: "命中費用",
    chartNoteFree: "綠色段為當日命中量。快取命中不計費，不計入實付。",
    chartNotePaid: "三段分別為未命中費用、命中費用與輸出費用。",
    formulaHitFree: "{n} tokens · 免費",
    colLat: "延遲",
    latSec: "{n} 秒",
    colSrc: "計費來源",
    empty: "此篩選範圍暫無用量紀錄。",
    loading: "載入用量數據中…",
    loadErr: "無法讀取用量明細，請稍後再試。",
    prev: "上一頁",
    next: "下一頁",
    pageInfo: "第 {p} / {tp} 頁 · 共 {t} 筆",
    copyId: "複製 Request ID",
    copied: "已複製",
    srcPayg: "Deep 實付",
    srcPass: "通行證抵扣",
    srcFreeHit: "永久免費 · $0",
    srcPromoFree: "免費額度",
    formulaMiss: "未命中",
    formulaHit: "命中",
    formulaOut: "輸出",
    formulaTotal: "實付合計",
    formulaOfficial: "官方同窗口",
    formulaCacheSaved: "快取節省",
    chartTitle: "每日費用拆解（未命中 / 命中 / 輸出）",
    fallbackHint: "目前使用 API 備援讀取，詳細拆解可能受分頁限制。",
    recentTitle: "最近 5 筆呼叫",
    recentKicker: "最近活動",
    viewAll: "查看全部 →",
    viewDetail: "查看逐筆明細 →",
    goQuick: "前往快速開始 →",
    recentEmpty: "尚未有 API 呼叫紀錄。前往「快速開始」即可 30 秒完成第一筆測試。",
    savedCompactLabel: "近 30 日對比官方已省",
  },
  "zh-Hans": {
    proofTitle: "较官方节省验证",
    proofKicker: "较官方节省",
    savedOfficial: "对比 DeepSeek 官方同窗口价已省",
    savedCache: "缓存命中额外省下",
    hitRate: "真实缓存命中率",
    promoSaved: "缓存命中永久免费省下",
    officialRow: "官方同窗口",
    oursRow: "CacheDeep 实付",
    miss: "未命中输入",
    hit: "缓存命中",
    out: "输出",
    passNote: "通行证抵扣 {n} 笔（{d} Deep 等值不计现金）",
    windowNote: "高峰 {p} 笔 · 离峰 {o} 笔（含中国法定节假日与调休）",
    kimiNote: "两款模型独立计价；deepseek-v4.1-flash 离峰为官方高峰价 0.25×、高峰为 0.5×，缓存命中输入永久 $0（0×）；kimi-k3.2-flash 仅计入缓存命中节省，不计入官方折扣宣称。",
    today: "今日",
    d7: "7 日",
    d30: "30 日",
    d90: "90 日",
    custom: "自定义",
    apply: "应用",
    allModels: "全部模型",
    allKeys: "全部密钥",
    allCache: "全部缓存",
    cacheHit: "仅命中",
    cacheMiss: "仅未命中",
    exportCsv: "导出 CSV",
    tabDay: "按日",
    tabModel: "按模型",
    tabKey: "按 API 密钥",
    tabReq: "逐笔明细",
    colDay: "日期 (UTC+8)",
    colModel: "模型",
    colKey: "API 密钥",
    colWhen: "时间",
    colReqs: "调用",
    colTokens: "Tokens (未命中 / 命中 / 输出)",
    colMissTok: "未命中",
    colHitTok: "命中",
    colOutTok: "输出",
    colMissCost: "未命中费用",
    colHitCost: "命中费用",
    colOutCost: "输出费用",
    colTotal: "实付",
    colSaved: "省下",
    hitFree: "免费",
    hitFreeHint: "缓存命中输入不计费",
    hitFreeNote: "命中免费",
    tableNote: "缓存命中输入不计费，命中费用显示为免费。省下紧接实付，为对比官方同窗口价的节省。",
    chartHitFree: "命中（免费）",
    chartHitPaid: "命中费用",
    chartNoteFree: "绿色段为当日命中量。缓存命中不计费，不计入实付。",
    chartNotePaid: "三段分别为未命中费用、命中费用与输出费用。",
    formulaHitFree: "{n} tokens · 免费",
    colLat: "延迟",
    latSec: "{n} 秒",
    colSrc: "计费来源",
    empty: "此筛选范围暂无用量记录。",
    loading: "加载用量数据中…",
    loadErr: "无法读取用量明细，请稍后再试。",
    prev: "上一页",
    next: "下一页",
    pageInfo: "第 {p} / {tp} 页 · 共 {t} 笔",
    copyId: "复制 Request ID",
    copied: "已复制",
    srcPayg: "Deep 实付",
    srcPass: "通行证抵扣",
    srcFreeHit: "永久免费 · $0",
    srcPromoFree: "免费额度",
    formulaMiss: "未命中",
    formulaHit: "命中",
    formulaOut: "输出",
    formulaTotal: "实付合计",
    formulaOfficial: "官方同窗口",
    formulaCacheSaved: "缓存节省",
    chartTitle: "每日费用拆解（未命中 / 命中 / 输出）",
    fallbackHint: "当前使用 API 备援读取，详细拆解可能受分页限制。",
    recentTitle: "最近 5 笔调用",
    recentKicker: "最近活动",
    viewAll: "查看全部 →",
    viewDetail: "查看逐笔明细 →",
    goQuick: "前往快速开始 →",
    recentEmpty: "尚未有 API 调用记录。前往「快速开始」即可 30 秒完成第一笔测试。",
    savedCompactLabel: "近 30 日对比官方已省",
  },
  en: {
    proofTitle: "Saved vs Official Proof",
    proofKicker: "Saved vs official",
    savedOfficial: "Saved vs DeepSeek official window rate",
    savedCache: "Extra saved from cache hits",
    hitRate: "True cache hit rate",
    promoSaved: "Permanent free-hit savings",
    officialRow: "Official window",
    oursRow: "CacheDeep billed",
    miss: "Input miss",
    hit: "Cache hit",
    out: "Output",
    passNote: "{n} pass-waived calls ({d} Deep eq. excluded from cash)",
    windowNote: "Peak {p} · Off-peak {o} (incl. CN public holidays)",
    kimiNote: "Both models are billed independently; deepseek-v4.1-flash is off-peak 0.25× / peak 0.5× official peak, cache hits permanently $0 (0×); kimi-k3.2-flash counts cache-hit savings only.",
    today: "Today",
    d7: "7d",
    d30: "30d",
    d90: "90d",
    custom: "Custom",
    apply: "Apply",
    allModels: "All models",
    allKeys: "All keys",
    allCache: "All cache",
    cacheHit: "Hit only",
    cacheMiss: "Miss only",
    exportCsv: "Export CSV",
    tabDay: "By Day",
    tabModel: "By Model",
    tabKey: "By API Key",
    tabReq: "Requests",
    colDay: "Day (UTC+8)",
    colModel: "Model",
    colKey: "API Key",
    colWhen: "Time",
    colReqs: "Calls",
    colTokens: "Tokens (miss / hit / out)",
    colMissTok: "Miss",
    colHitTok: "Hit",
    colOutTok: "Output",
    colMissCost: "Miss cost",
    colHitCost: "Hit cost",
    colOutCost: "Out cost",
    colTotal: "Billed",
    colSaved: "Saved",
    hitFree: "Free",
    hitFreeHint: "Cache-hit input is not billed",
    hitFreeNote: "Hits free",
    tableNote: "Cache-hit input is free, so hit cost shows Free. Saved sits beside Billed and is the amount saved versus the official window rate.",
    chartHitFree: "Hit (free)",
    chartHitPaid: "Hit cost",
    chartNoteFree: "The green band is that day's hit volume. Cache hits are free and are not included in billed cost.",
    chartNotePaid: "The three parts are miss cost, hit cost, and output cost.",
    formulaHitFree: "{n} tokens · Free",
    colLat: "Latency",
    latSec: "{n}s",
    colSrc: "Source",
    empty: "No usage records for this filter.",
    loading: "Loading usage breakdown…",
    loadErr: "Could not load usage details. Please try again.",
    prev: "Prev",
    next: "Next",
    pageInfo: "Page {p} / {tp} · {t} rows",
    copyId: "Copy Request ID",
    copied: "Copied",
    srcPayg: "Pay-as-you-go",
    srcPass: "Pass waived",
    srcFreeHit: "Free · $0",
    srcPromoFree: "Free credit",
    formulaMiss: "Miss",
    formulaHit: "Hit",
    formulaOut: "Output",
    formulaTotal: "Billed total",
    formulaOfficial: "Official window",
    formulaCacheSaved: "Cache saved",
    chartTitle: "Daily cost breakdown (miss / hit / output)",
    fallbackHint: "Using API fallback; detailed rows may be page-capped.",
    recentTitle: "Recent 5 Calls",
    recentKicker: "Recent activity",
    viewAll: "View all →",
    viewDetail: "View breakdown →",
    goQuick: "Open Quick Start →",
    recentEmpty: "No API calls yet. Open Quick Start to run your first test in 30 seconds.",
    savedCompactLabel: "Saved vs official (30d)",
  },
};

function getLang() {
  try {
    const s = localStorage.getItem("cachedeep-lang") || "";
    if (COPY[s]) return s;
  } catch { /* ignore */ }
  const doc = document.documentElement.lang || "";
  if (COPY[doc]) return doc;
  return "zh-Hant";
}

function tr(key, vars = {}) {
  const dict = COPY[getLang()] || COPY["zh-Hant"];
  let s = dict[key] || COPY["zh-Hant"][key] || key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "on") {
      for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    } else {
      node.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child == null || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function fmtUnit(usd, unit) {
  const v = Number(usd || 0);
  if (unit === "usd") {
    const d = v > 0 && v < 0.01 ? 5 : v > 0 && v < 1 ? 4 : 2;
    return `$${v.toFixed(d)}`;
  }
  const deep = v / 0.1;
  const d = deep > 0 && deep < 0.01 ? 4 : deep > 0 && deep < 0.1 ? 3 : 2;
  return `${deep.toFixed(d)} Deep`;
}

function fmtInt(n) {
  return Math.max(0, Math.round(Number(n) || 0)).toLocaleString("en-US");
}

function isHitFree(usd) {
  return !(Number(usd) > 0);
}

function hitCostNode(usd, unit) {
  if (isHitFree(usd)) {
    return el("span", {
      class: "cd-usg-free",
      text: tr("hitFree"),
      title: tr("hitFreeHint"),
    });
  }
  return document.createTextNode(fmtUnit(usd, unit));
}

function billedCell(usd, unit) {
  return el("td", { class: "is-num cd-usg-billed", text: fmtUnit(usd, unit) });
}

function savedCell(row, unit) {
  const freeHits = isHitFree(row.hit_usd) && Number(row.hit_tokens || 0) > 0;
  return el("td", { class: "is-num cd-usg-saved" }, [
    el("strong", { text: fmtUnit(row.saved_vs_official_usd, unit) }),
    freeHits ? el("span", { class: "cd-usg-saved_note", text: tr("hitFreeNote") }) : null,
  ]);
}

function latencyBandClass(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n <= 50) return "is-lat-ok";
  if (n <= 90) return "is-lat-warn";
  return "is-lat-bad";
}

function latencySeconds(row) {
  if (row?.latency_s != null && row.latency_s !== "") return Number(row.latency_s);
  if (row?.latencyMs != null) return Number(row.latencyMs) / 1000;
  if (row?.latency_ms != null) return Number(row.latency_ms) / 1000;
  return null;
}

function latencyCell(row) {
  const sec = latencySeconds(row);
  if (sec == null || !Number.isFinite(sec)) {
    return el("td", { class: "is-num", text: "—" });
  }
  const band = latencyBandClass(sec);
  const shown = Number.isInteger(sec) ? String(sec) : sec.toFixed(1);
  return el("td", { class: "is-num" }, [
    el("span", { class: `cd-usage-latency ${band}`.trim(), text: tr("latSec", { n: shown }) }),
  ]);
}

function fmtWhen(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(getLang(), { hour12: false });
  } catch {
    return iso;
  }
}

function srcLabel(src) {
  if (src === "pass") return { text: tr("srcPass"), cls: "cd-badge--warn" };
  if (src === "free_hit") return { text: tr("srcFreeHit"), cls: "cd-badge--ok" };
  if (src === "promo_free") return { text: tr("srcPromoFree"), cls: "cd-badge--accent" };
  return { text: tr("srcPayg"), cls: "" };
}

function buildQuery(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== "" && v !== "all") sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

async function fetchJson(url) {
  const res = await fetch(url, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    const err = new Error(data?.error || `http_${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function renderProofCardNode(data, unit, { onToggleUnit, compact = false, onOpenUsage } = {}) {
  const s = data?.savings || {};
  const t = data?.totals || {};
  const offUsd = Number(s.deepseek_official_usd || 0);
  const dsBilledUsd = Math.max(0, offUsd - Number(s.saved_vs_official_usd || 0));
  const maxBar = Math.max(offUsd, Number(t.billed_usd || 0), 1e-9);
  const offPct = offUsd > 0 ? Math.min(100, (offUsd / maxBar) * 100) : 0;
  const billedBase = offUsd > 0 ? dsBilledUsd : Number(t.billed_usd || 0);
  const totBilled = Math.max(Number(t.billed_usd || 0), 1e-9);
  const missShare = Number(t.miss_usd || 0) / totBilled;
  const hitShare = Number(t.hit_usd || 0) / totBilled;
  const outShare = Number(t.out_usd || 0) / totBilled;
  const billedPct = Math.min(100, (billedBase / maxBar) * 100);

  const card = el("section", {
    class: compact ? "cd-proof-card cd-proof-card--compact" : "cd-proof-card",
    "aria-label": tr("proofTitle"),
  });

  const toggleBtn = onToggleUnit
    ? el("button", {
        type: "button",
        class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost cd-mono-num",
        text: unit === "deep" ? "DEEP | usd" : "deep | USD",
        on: { click: onToggleUnit },
      })
    : null;

  card.appendChild(
    el("div", { class: "cd-proof-head" }, [
      el("div", {}, [
        el("div", { class: "cd-c-kicker", text: tr("proofKicker") }),
        el("h3", { text: tr("proofTitle") }),
      ]),
      toggleBtn,
    ])
  );

  card.appendChild(
    el("div", { class: "cd-proof-hero" }, [
      el("span", { class: "cd-proof-big", text: fmtUnit(s.saved_vs_official_usd, unit) }),
      s.saved_vs_official_pct > 0
        ? el("span", { class: "cd-proof-pct", text: `-${s.saved_vs_official_pct}%` })
        : null,
      el("span", { class: "cd-muted", style: "font-size:13px", text: compact ? tr("savedCompactLabel") : tr("savedOfficial") }),
    ])
  );

  card.appendChild(
    el("div", { class: "cd-proof-bars" }, [
      el("div", { class: "cd-proof-barrow" }, [
        el("span", { class: "cd-muted", text: tr("officialRow") }),
        el("div", { class: "cd-proof-track" }, [
          el("div", { class: "cd-proof-seg cd-proof-seg--official", style: `width:${offPct}%` }),
        ]),
        el("span", { class: "cd-mono-num", style: "text-align:right", text: fmtUnit(offUsd, unit) }),
      ]),
      el("div", { class: "cd-proof-barrow" }, [
        el("span", { class: "cd-muted", text: tr("oursRow") }),
        el("div", { class: "cd-proof-track" }, [
          el("div", { class: "cd-proof-seg cd-proof-seg--miss", style: `width:${billedPct * missShare}%` }),
          el("div", { class: "cd-proof-seg cd-proof-seg--hit", style: `width:${billedPct * hitShare}%` }),
          el("div", { class: "cd-proof-seg cd-proof-seg--out", style: `width:${billedPct * outShare}%` }),
        ]),
        el("span", { class: "cd-mono-num", style: "text-align:right", text: fmtUnit(t.billed_usd, unit) }),
      ]),
    ])
  );

  card.appendChild(
    el("div", { class: "cd-proof-legend" }, [
      el("span", {}, [el("i", { style: "background:var(--accent)" }), tr("miss")]),
      el("span", {}, [el("i", { style: "background:var(--ok)" }), `${tr("hit")} ($0)`]),
      el("span", {}, [el("i", { style: "background:var(--ink-2)" }), tr("out")]),
    ])
  );

  if (compact) {
    if (onOpenUsage) {
      card.appendChild(
        el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:10px;border-top:1px solid var(--line)" }, [
          el("span", { class: "cd-subtle cd-mono-num", style: "font-size:14px", text: `${fmtInt(t.requests)} ${tr("colReqs")}` }),
          el("button", {
            type: "button",
            class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost",
            text: tr("viewDetail"),
            on: { click: () => onOpenUsage() },
          }),
        ])
      );
    }
    return card;
  }

  card.appendChild(
    el("div", { class: "cd-proof-grid" }, [
      el("div", { class: "cd-proof-stat" }, [
        el("span", { text: tr("savedCache") }),
        el("strong", { text: fmtUnit(s.saved_vs_nocache_usd, unit) }),
      ]),
      el("div", { class: "cd-proof-stat" }, [
        el("span", { text: tr("hitRate") }),
        el("strong", { text: `${Number(t.hit_rate_pct || 0).toFixed(1)}%` }),
      ]),
      el("div", { class: "cd-proof-stat" }, [
        el("span", { text: tr("promoSaved") }),
        el("strong", { text: fmtUnit(s.promo_free_hit_saved_usd, unit) }),
      ]),
      el("div", { class: "cd-proof-stat" }, [
        el("span", { text: tr("colReqs") }),
        el("strong", { text: fmtInt(t.requests) }),
      ]),
    ])
  );

  const footLines = [
    tr("windowNote", { p: fmtInt(t.peak_requests), o: fmtInt(t.off_peak_requests) }),
    tr("kimiNote"),
  ];
  if (Number(t.pass_waived_requests || 0) > 0) {
    footLines.push(tr("passNote", { n: fmtInt(t.pass_waived_requests), d: Number(t.pass_waived_deep || 0).toFixed(2) }));
  }
  if (data?.source === "api_fallback") {
    footLines.push(tr("fallbackHint"));
  }
  card.appendChild(el("p", { class: "cd-proof-foot", text: footLines.join(" · ") }));
  return card;
}

/**
 * Compact Saved vs Official hero card for `/console/#dash`.
 */
export function mountSavingsProofCard(container, { range = "30d", apiBase = "/api/pay/usage", compact = false, onOpenUsage, onSummary } = {}) {
  if (!container) return { refresh: async () => {} };
  let unit = "deep";
  let lastData = null;

  const paint = () => {
    container.replaceChildren();
    if (!lastData) return;
    container.appendChild(
      renderProofCardNode(lastData, unit, {
        compact,
        onOpenUsage,
        onToggleUnit: () => {
          unit = unit === "deep" ? "usd" : "deep";
          paint();
        },
      })
    );
  };

  const refresh = async () => {
    try {
      lastData = await fetchJson(`${apiBase}/summary${buildQuery({ range })}`);
      onSummary?.(lastData);
      paint();
    } catch {
      container.replaceChildren();
    }
  };

  void refresh();
  return { refresh };
}

/**
 * Compact Recent 5 Calls card for `/console/#dash` (Choice 2A).
 */
export function mountRecentCallsCard(container, { limit = 5, apiBase = "/api/pay/usage", onOpenUsage, onOpenQuick } = {}) {
  if (!container) return { refresh: async () => {} };
  let items = null;
  let failed = false;

  const paint = () => {
    const card = el("section", { class: "cd-c-card", style: "height:100%;display:flex;flex-direction:column;gap:12px", "aria-label": tr("recentTitle") });
    card.appendChild(
      el("div", { style: "display:flex;align-items:flex-start;justify-content:space-between;gap:10px" }, [
        el("div", {}, [
          el("div", { class: "cd-c-kicker", text: tr("recentKicker") }),
          el("h3", { text: tr("recentTitle") }),
        ]),
        onOpenUsage
          ? el("button", { type: "button", class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost", text: tr("viewAll"), on: { click: () => onOpenUsage() } })
          : null,
      ])
    );

    if (failed || !items || !items.length) {
      const box = el("div", { class: "cd-empty", style: "flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px" }, [
        el("span", { text: failed ? tr("loadErr") : tr("recentEmpty") }),
        !failed && onOpenQuick
          ? el("button", { type: "button", class: "cd-c-btn cd-c-btn--sm cd-c-btn--primary", text: tr("goQuick"), on: { click: () => onOpenQuick() } })
          : null,
      ]);
      card.appendChild(box);
      container.replaceChildren(card);
      return;
    }

    const thead = el("thead", {}, [
      el("tr", {}, [
        el("th", { text: tr("colModel") }),
        el("th", { class: "is-num", text: tr("colTotal") }),
        el("th", { class: "is-num", text: tr("colLat") }),
      ]),
    ]);
    const tbody = el("tbody");
    for (const r of items.slice(0, limit)) {
      const tShort = (() => {
        try { return new Date(r.at).toLocaleTimeString(getLang(), { hour: "2-digit", minute: "2-digit", hour12: false }); } catch { return ""; }
      })();
      tbody.appendChild(
        el("tr", {}, [
          el("td", {}, [
            el("div", { class: "cd-mono-num", style: "font-size:14px", text: r.model || "—" }),
            el("div", { class: "cd-subtle cd-mono-num", style: "font-size:13px", text: `${tShort}${r.hit_tokens > 0 ? ` · ${fmtInt(r.hit_tokens)} hit` : ""}` }),
          ]),
          el("td", { class: "is-num", text: fmtUnit(r.total_usd, "deep") }),
          latencyCell(r),
        ])
      );
    }
    card.appendChild(el("div", { class: "cd-table-wrap" }, [el("table", { class: "cd-c-table", style: "min-width:0" }, [thead, tbody])]));
    container.replaceChildren(card);
  };

  const refresh = async () => {
    try {
      const data = await fetchJson(`${apiBase}/requests${buildQuery({ page: 1, page_size: limit })}`);
      items = Array.isArray(data?.items) ? data.items : [];
      failed = false;
    } catch {
      items = [];
      failed = true;
    }
    paint();
  };

  void refresh();
  return { refresh };
}

/**
 * Full `#usage` workbench: Proof card + filters + daily stacked bar chart
 * + By Day / By Model / By Key / Paginated Requests w/ expandable formula drawer + CSV export.
 */
export function mountUsageWorkbench(container, { apiBase = "/api/pay/usage" } = {}) {
  if (!container) return { refresh: async () => {} };

  const state = {
    range: "30d",
    from: "",
    to: "",
    model: "all",
    token_id: "all",
    cache: "all",
    tab: "day",
    unit: "deep",
    page: 1,
    pageSize: 50,
    expandedId: null,
    summary: null,
    reqs: null,
    loading: false,
    error: null,
  };

  const root = el("div", { class: "cd-usg-root" });
  container.replaceChildren(root);

  const loadAll = async ({ keepPage = false } = {}) => {
    if (!keepPage) state.page = 1;
    state.loading = true;
    state.error = null;
    try {
      const sumQ = buildQuery({
        range: state.range,
        from: state.range === "custom" ? state.from : "",
        to: state.range === "custom" ? state.to : "",
        model: state.model,
        token_id: state.token_id,
      });
      const reqQ = buildQuery({
        range: state.range,
        from: state.range === "custom" ? state.from : "",
        to: state.range === "custom" ? state.to : "",
        model: state.model,
        token_id: state.token_id,
        cache: state.cache,
        page: state.page,
        page_size: state.pageSize,
      });
      const [summary, reqs] = await Promise.all([
        fetchJson(`${apiBase}/summary${sumQ}`),
        state.tab === "req" ? fetchJson(`${apiBase}/requests${reqQ}`) : Promise.resolve(state.reqs),
      ]);
      state.summary = summary;
      if (state.tab === "req") state.reqs = reqs;
    } catch (e) {
      state.error = e?.message || "load_failed";
    } finally {
      state.loading = false;
      paint();
    }
  };

  const downloadCsv = async () => {
    const q = buildQuery({
      range: state.range,
      from: state.range === "custom" ? state.from : "",
      to: state.range === "custom" ? state.to : "",
      model: state.model,
      token_id: state.token_id,
      cache: state.cache,
    });
    const res = await fetch(`${apiBase}/export.csv${q}`, { credentials: "include" });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = el("a", {
      href: url,
      download: `cachedeep-usage-${state.range}.csv`,
    });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const buildFilterBar = () => {
    const bar = el("div", { class: "cd-usg-filters" });
    const rangeRow = el("div", { class: "cd-usg-filters_row" });
    const filterRow = el("div", { class: "cd-usg-filters_row" });
    const rangeSeg = el("div", { class: "cd-seg", role: "group" });
    for (const [val, label] of [
      ["today", tr("today")],
      ["7d", tr("d7")],
      ["30d", tr("d30")],
      ["90d", tr("d90")],
      ["custom", tr("custom")],
    ]) {
      rangeSeg.appendChild(
        el("button", {
          type: "button",
          class: state.range === val ? "is-active" : "",
          text: label,
          on: {
            click: () => {
              state.range = val;
              state.expandedId = null;
              if (val !== "custom") void loadAll();
              else paint();
            },
          },
        })
      );
    }
    rangeRow.appendChild(rangeSeg);

    if (state.range === "custom") {
      const fromIn = el("input", {
        type: "date",
        class: "cd-c-input",
        value: state.from || state.summary?.from || "",
        on: { change: (e) => { state.from = e.target.value; } },
      });
      const toIn = el("input", {
        type: "date",
        class: "cd-c-input",
        value: state.to || state.summary?.to || "",
        on: { change: (e) => { state.to = e.target.value; } },
      });
      rangeRow.append(
        fromIn,
        toIn,
        el("button", {
          type: "button",
          class: "cd-c-btn cd-c-btn--primary cd-c-btn--sm",
          text: tr("apply"),
          on: { click: () => void loadAll() },
        })
      );
    }

    const modelSel = el("select", {
      class: "cd-c-select",
      "aria-label": tr("colModel"),
      on: { change: (e) => { state.model = e.target.value; void loadAll(); } },
    }, [
      el("option", { value: "all", selected: state.model === "all", text: tr("allModels") }),
      el("option", { value: "deepseek-v4.1-flash", selected: state.model === "deepseek-v4.1-flash", text: "deepseek-v4.1-flash" }),
      el("option", { value: "kimi-k3.2-flash", selected: state.model === "kimi-k3.2-flash", text: "kimi-k3.2-flash" }),
    ]);

    const keySel = el("select", {
      class: "cd-c-select",
      "aria-label": tr("colKey"),
      on: { change: (e) => { state.token_id = e.target.value; void loadAll(); } },
    }, [el("option", { value: "all", selected: state.token_id === "all", text: tr("allKeys") })]);

    for (const k of state.summary?.available_keys || []) {
      if (k.token_id == null) continue;
      keySel.appendChild(
        el("option", {
          value: String(k.token_id),
          selected: String(state.token_id) === String(k.token_id),
          text: k.token_name || `#${k.token_id}`,
        })
      );
    }

    const cacheSel = el("select", {
      class: "cd-c-select",
      "aria-label": tr("allCache"),
      on: { change: (e) => { state.cache = e.target.value; void loadAll(); } },
    }, [
      el("option", { value: "all", selected: state.cache === "all", text: tr("allCache") }),
      el("option", { value: "hit", selected: state.cache === "hit", text: tr("cacheHit") }),
      el("option", { value: "miss", selected: state.cache === "miss", text: tr("cacheMiss") }),
    ]);

    filterRow.append(modelSel, keySel);
    if (state.tab === "req") filterRow.append(cacheSel);
    filterRow.append(
      el("button", {
        type: "button",
        class: "cd-c-btn cd-c-btn--ghost cd-c-btn--sm",
        style: "margin-left:auto",
        text: tr("exportCsv"),
        on: { click: () => void downloadCsv() },
      })
    );
    bar.append(rangeRow, filterRow);
    return bar;
  };

  const buildDailyChart = (byDay) => {
    const days = [...(byDay || [])].sort((a, b) => String(a.day || "").localeCompare(String(b.day || "")));
    if (!days.length) return null;
    const hitsFree = days.every((d) => isHitFree(d.hit_usd));
    const maxUsd = Math.max(
      ...days.map((d) => {
        const miss = Number(d.miss_usd || 0);
        const hit = hitsFree ? 0 : Number(d.hit_usd || 0);
        const out = Number(d.out_usd || 0);
        return Math.max(Number(d.billed_usd ?? d.total_usd ?? 0), miss + hit + out);
      }),
      1e-9
    );
    const maxHitTok = Math.max(...days.map((d) => Number(d.hit_tokens || 0)), 1);
    const cols = el("div", { class: "cd-usg-days", style: `--usg-days:${days.length}` });
    days.forEach((d) => {
      const miss = Number(d.miss_usd || 0);
      const hitUsd = Number(d.hit_usd || 0);
      const out = Number(d.out_usd || 0);
      const hitTok = Number(d.hit_tokens || 0);
      const missPct = Math.min(100, Math.max(0, (miss / maxUsd) * 100));
      const hitCostPct = Math.min(100, Math.max(0, (hitUsd / maxUsd) * 100));
      const outPct = Math.min(100, Math.max(0, (out / maxUsd) * 100));
      const hitVolPct = Math.min(100, Math.max(hitTok > 0 ? 8 : 0, (hitTok / maxHitTok) * 100));
      const hitLabel = hitsFree
        ? `${tr("hit")} ${fmtInt(hitTok)} · ${tr("hitFree")}`
        : `${tr("hit")} ${fmtUnit(hitUsd, state.unit)}`;
      const costStack = el("div", { class: "cd-usg-bar cd-usg-bar--cost" }, [
        el("div", { class: "cd-usg-bar__miss", style: `height:${missPct}%` }),
        hitsFree ? null : el("div", { class: "cd-usg-bar__hit", style: `height:${hitCostPct}%` }),
        el("div", { class: "cd-usg-bar__out", style: `height:${outPct}%` }),
      ]);
      cols.appendChild(
        el("div", {
          class: "cd-usg-day",
          title: `${d.day}: ${tr("colTotal")} ${fmtUnit(d.billed_usd, state.unit)} · ${tr("miss")} ${fmtUnit(miss, state.unit)} · ${hitLabel} · ${tr("out")} ${fmtUnit(out, state.unit)}`,
        }, [
          hitsFree
            ? el("div", { class: "cd-usg-hitlane" }, [
                el("div", {
                  class: `cd-usg-hitlane_fill${hitTok > 0 ? " is-on" : ""}`,
                  style: `height:${hitVolPct}%`,
                }),
              ])
            : null,
          costStack,
          el("span", { class: "cd-usg-day_label", text: String(d.day || "").slice(8) || String(d.day || "").slice(5) }),
        ])
      );
    });
    return el("div", { class: "cd-usg-chart" }, [
      el("div", { class: "cd-usg-chart_head" }, [
        el("div", { class: "cd-usg-chart_title", text: tr("chartTitle") }),
        el("p", { class: "cd-usg-chart_note", text: hitsFree ? tr("chartNoteFree") : tr("chartNotePaid") }),
      ]),
      el("div", { class: "cd-usg-legend" }, [
        el("span", {}, [el("i", { class: "is-miss" }), tr("miss")]),
        el("span", {}, [el("i", { class: "is-hit" }), hitsFree ? tr("chartHitFree") : tr("chartHitPaid")]),
        el("span", {}, [el("i", { class: "is-out" }), tr("out")]),
      ]),
      el("div", { class: "cd-usg-plot" }, [cols]),
    ]);
  };

  const buildAggTable = (rows, firstLabel, firstKey) => {
    if (!rows?.length) return el("div", { class: "cd-empty", text: tr("empty") });
    const thead = el("thead", {}, [
      el("tr", {}, [
        el("th", { text: firstLabel }),
        el("th", { class: "is-num", text: tr("colReqs") }),
        el("th", { class: "is-num", text: tr("colMissTok") }),
        el("th", { class: "is-num", text: tr("colHitTok") }),
        el("th", { class: "is-num", text: tr("colOutTok") }),
        el("th", { class: "is-num", text: tr("colMissCost") }),
        el("th", { class: "is-num cd-usg-hitcol", text: tr("colHitCost") }),
        el("th", { class: "is-num", text: tr("colOutCost") }),
        el("th", { class: "is-num cd-usg-paypair", text: tr("colTotal") }),
        el("th", { class: "is-num cd-usg-paypair", text: tr("colSaved") }),
      ]),
    ]);
    const tbody = el("tbody");
    for (const r of rows) {
      tbody.appendChild(
        el("tr", {}, [
          el("td", {}, [el("code", { class: "cd-mono-num", text: String(r[firstKey] || "—") })]),
          el("td", { class: "is-num", text: fmtInt(r.requests) }),
          el("td", { class: "is-num", text: fmtInt(r.miss_tokens) }),
          el("td", { class: "is-num", text: fmtInt(r.hit_tokens) }),
          el("td", { class: "is-num", text: fmtInt(r.out_tokens) }),
          el("td", { class: "is-num", text: fmtUnit(r.miss_usd, state.unit) }),
          el("td", { class: "is-num cd-usg-hitcol" }, [hitCostNode(r.hit_usd, state.unit)]),
          el("td", { class: "is-num", text: fmtUnit(r.out_usd, state.unit) }),
          billedCell(r.billed_usd, state.unit),
          savedCell(r, state.unit),
        ])
      );
    }
    return el("div", {}, [
      el("p", { class: "cd-usg-table_note", text: tr("tableNote") }),
      el("div", { class: "cd-table-wrap" }, [el("table", { class: "cd-c-table cd-usg-table" }, [thead, tbody])]),
    ]);
  };

  const buildRequestsTable = () => {
    const data = state.reqs;
    const items = data?.items || [];
    if (!items.length) return el("div", { class: "cd-empty", text: tr("empty") });
    const thead = el("thead", {}, [
      el("tr", {}, [
        el("th", { text: tr("colWhen") }),
        el("th", { text: tr("colModel") }),
        el("th", { class: "is-num", text: tr("colMissTok") }),
        el("th", { class: "is-num", text: tr("colHitTok") }),
        el("th", { class: "is-num", text: tr("colOutTok") }),
        el("th", { class: "is-num cd-usg-hitcol", text: tr("colHitCost") }),
        el("th", { class: "is-num cd-usg-paypair", text: tr("colTotal") }),
        el("th", { class: "is-num cd-usg-paypair", text: tr("colSaved") }),
        el("th", { class: "is-num", text: tr("colLat") }),
      ]),
    ]);
    const tbody = el("tbody");
    for (const r of items) {
      const badge = srcLabel(r.billing_source);
      const isOpen = state.expandedId === r.id;
      const trNode = el("tr", {
        class: "is-expandable",
        on: {
          click: () => {
            state.expandedId = isOpen ? null : r.id;
            paint();
          },
        },
      }, [
        el("td", { class: "cd-mono-num", text: fmtWhen(r.when) }),
        el("td", {}, [el("code", { class: "cd-mono-num", text: r.model })]),
        el("td", { class: "is-num", text: fmtInt(r.miss_tokens) }),
        el("td", { class: "is-num", text: fmtInt(r.hit_tokens) }),
        el("td", { class: "is-num", text: fmtInt(r.out_tokens) }),
        el("td", { class: "is-num cd-usg-hitcol" }, [hitCostNode(r.hit_usd, state.unit)]),
        billedCell(r.total_usd, state.unit),
        savedCell(r, state.unit),
        latencyCell(r),
      ]);
      tbody.appendChild(trNode);

      if (isOpen) {
        const copyBtn = r.request_id
          ? el("button", {
              type: "button",
              class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost",
              text: tr("copyId"),
              on: {
                click: async (ev) => {
                  ev.stopPropagation();
                  try { await navigator.clipboard.writeText(r.request_id); } catch { /* ignore */ }
                  copyBtn.textContent = tr("copied");
                  setTimeout(() => { copyBtn.textContent = tr("copyId"); }, 1400);
                },
              },
            })
          : null;

        tbody.appendChild(
          el("tr", { class: "cd-c-drawer" }, [
            el("td", { colspan: "9" }, [
              el("div", { class: "cd-c-formula" }, [
                el("div", { text: `${tr("colKey")}: ${r.token_name || "—"}` }),
                el("div", {}, [el("span", { class: `cd-badge ${badge.cls}`, text: badge.text })]),
                el("div", { text: `${tr("formulaMiss")}: ${fmtInt(r.miss_tokens)} × $${r.unit_rates_per_1m?.miss_usd}/1M = ${fmtUnit(r.miss_usd, state.unit)}` }),
                el("div", {
                  text: isHitFree(r.hit_usd)
                    ? `${tr("formulaHit")}: ${tr("formulaHitFree", { n: fmtInt(r.hit_tokens) })}`
                    : `${tr("formulaHit")}: ${fmtInt(r.hit_tokens)} × $${r.unit_rates_per_1m?.hit_usd}/1M = ${fmtUnit(r.hit_usd, state.unit)}`,
                }),
                el("div", { text: `${tr("formulaOut")}: ${fmtInt(r.out_tokens)} × $${r.unit_rates_per_1m?.out_usd}/1M = ${fmtUnit(r.out_usd, state.unit)}` }),
                el("div", { text: `${tr("formulaTotal")}: ${fmtUnit(r.total_usd, state.unit)}` }),
                r.official_usd != null
                  ? el("div", { text: `${tr("formulaOfficial")}: ${fmtUnit(r.official_usd, state.unit)} (${tr("colSaved")} ${fmtUnit(r.saved_vs_official_usd, state.unit)})` })
                  : null,
                el("div", { text: `${tr("formulaCacheSaved")}: ${fmtUnit(r.saved_vs_nocache_usd, state.unit)}` }),
              ]),
              el("div", { style: "display:flex;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap" }, [
                r.request_id ? el("code", { class: "cd-mono-num cd-subtle", style: "font-size:14px", text: r.request_id }) : null,
                copyBtn,
              ]),
            ]),
          ])
        );
      }
    }
    const total = Number(data?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / state.pageSize));
    const pager = el("div", { class: "cd-pager" }, [
      el("span", { class: "cd-mono-num", text: tr("pageInfo", { p: state.page, tp: totalPages, t: fmtInt(total) }) }),
      el("div", { style: "display:flex;gap:8px" }, [
        el("button", {
          type: "button",
          class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost",
          disabled: state.page <= 1,
          text: tr("prev"),
          on: { click: () => { state.page -= 1; state.expandedId = null; void loadAll({ keepPage: true }); } },
        }),
        el("button", {
          type: "button",
          class: "cd-c-btn cd-c-btn--sm cd-c-btn--ghost",
          disabled: state.page >= totalPages,
          text: tr("next"),
          on: { click: () => { state.page += 1; state.expandedId = null; void loadAll({ keepPage: true }); } },
        }),
      ]),
    ]);
    return el("div", {}, [
      el("div", { class: "cd-table-wrap" }, [el("table", { class: "cd-c-table" }, [thead, tbody])]),
      pager,
    ]);
  };

  const paint = () => {
    root.replaceChildren();
    if (state.summary) {
      root.appendChild(
        renderProofCardNode(state.summary, state.unit, {
          onToggleUnit: () => {
            state.unit = state.unit === "deep" ? "usd" : "deep";
            paint();
          },
        })
      );
    }
    root.appendChild(buildFilterBar());

    const tabs = el("div", { class: "cd-usg-tabs", role: "tablist" });
    for (const [id, label] of [
      ["day", tr("tabDay")],
      ["model", tr("tabModel")],
      ["key", tr("tabKey")],
      ["req", tr("tabReq")],
    ]) {
      tabs.appendChild(
        el("button", {
          type: "button",
          role: "tab",
          class: state.tab === id ? "is-active" : "",
          "aria-selected": String(state.tab === id),
          text: label,
          on: {
            click: () => {
              state.tab = id;
              state.expandedId = null;
              if (id === "req") void loadAll({ keepPage: true });
              else paint();
            },
          },
        })
      );
    }
    root.appendChild(tabs);

    if (state.loading && !state.summary) {
      root.appendChild(el("div", { class: "cd-empty", text: tr("loading") }));
      return;
    }
    if (state.error) {
      root.appendChild(el("div", { class: "cd-empty", style: "color:var(--down)", text: tr("loadErr") }));
      return;
    }

    if (state.tab === "day") {
      root.appendChild(buildDailyChart(state.summary?.by_day));
      root.appendChild(buildAggTable(state.summary?.by_day, tr("colDay"), "day"));
    } else if (state.tab === "model") {
      root.appendChild(buildAggTable(state.summary?.by_model, tr("colModel"), "model"));
    } else if (state.tab === "key") {
      root.appendChild(buildAggTable(state.summary?.by_key, tr("colKey"), "token_name"));
    } else {
      root.appendChild(buildRequestsTable());
    }
  };

  void loadAll();

  return {
    /** Soft refresh called by console live poll — skips while inspecting page > 1 or open drawer. */
    refresh: async () => {
      if (state.expandedId != null || state.range === "custom" || (state.tab === "req" && state.page > 1)) return;
      await loadAll({ keepPage: true });
    },
  };
}

/**
 * CacheDeep `/console/` Usage & Cache-Hit-Free Workbench (usg-v2-01).
 * - `#dash` compact proof card (`mountSavingsProofCard`)
 * - `#dash` recent 5 calls (`mountRecentCallsCard`)
 * - `#usage` flat editorial workbench (`mountUsageWorkbench`)
 *
 * Math invariants:
 * - DeepSeek official comparison bar shows DeepSeek billed ONLY
 *   (`dsBilledUsd = max(0, deepseek_official_usd - saved_vs_official_usd)`),
 *   so `official - billed = saved` is exact to the penny. Kimi billed is shown separately.
 * - Permanent $0 cache-hit spotlight uses `hit_tokens` + `saved_vs_nocache_usd`
 *   (the real value saved by not paying miss rate on cached tokens).
 *
 * Security: pure DOM creation (`createElement` / `textContent`), zero `innerHTML`.
 */

const COPY = {
  "zh-Hant": {
    title: "數據看板",
    proofTitle: "較官方節省",
    savedCompact: "近 30 日對比 DeepSeek 官方已省",
    freeSpotlight: "快取命中輸入 · 永久免費 $0",
    freeSavedSub: "免付省下 {v} · 不計入實付",
    freeHitRate: "{r}% 命中率",
    savedVsOfficial: "較官方已省",
    officialRatio: "DeepSeek 實付 {b} / 官方 {o}",
    billedTotal: "本期實付",
    billedSub: "僅計未命中輸入與輸出",
    calls: "呼叫次數",
    windowSub: "高峰 {p} · 離峰 {o}",
    passSub: "通行證抵扣 {n} 筆（{d} Deep 等值不計現金）",
    kimiNote: "另含 kimi-k3.2-flash 實付 {v}（獨立計價，不計入官方折扣宣稱）。",
    cmpOfficial: "DeepSeek 官方價",
    cmpOurs: "DeepSeek 實付",
    cmpNote: "僅 deepseek-v4.1-flash 納入同窗口官方價對比（含中國法定節假日與調休）；快取命中輸入永久 $0。",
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
    chartCostTitle: "每日費用拆解",
    chartHitTitle: "每日命中免費量（Tokens）",
    modeCost: "費用拆解",
    modeHit: "命中免費量",
    miss: "未命中輸入",
    out: "輸出",
    hitFree: "快取命中 · $0 免費",
    missTok: "未命中 Tokens",
    hitTok: "命中免費 Tokens",
    hasHitDot: "圓點表示當日有免費快取命中",
    tipBilled: "實付合計",
    tipMiss: "未命中",
    tipOut: "輸出",
    tipHitFree: "命中免費 ($0)",
    tipSaved: "免付省下",
    tipCalls: "呼叫",
    tabDay: "按日",
    tabModel: "按模型",
    tabKey: "按 API 金鑰",
    tabReq: "逐筆明細",
    colDay: "日期 (UTC+8)",
    colModel: "模型",
    colKey: "API 金鑰",
    colWhen: "時間",
    colInHit: "輸入 / 命中",
    colReqs: "呼叫",
    colBillTok: "未命中 / 輸出",
    colHitFree: "命中免費 ($0)",
    colTotal: "實付",
    colSaved: "較官方省下",
    colLat: "延遲",
    latSec: "{n} 秒",
    freeZero: "免費 $0",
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
    srcFreeHit: "命中免費 $0",
    srcPromoFree: "免費額度",
    formulaMiss: "未命中費用",
    formulaHit: "命中免費 ($0)",
    formulaOut: "輸出費用",
    formulaTotal: "實付合計",
    formulaOfficial: "官方同窗口",
    formulaCacheSaved: "快取命中省下",
    formulaKey: "API 金鑰",
    fallbackHint: "目前使用備援讀取，詳細拆解可能受分頁限制。",
    recentTitle: "最近 5 筆呼叫",
    recentKicker: "最近活動",
    viewAll: "查看全部 →",
    viewDetail: "查看明細 →",
    goQuick: "前往快速開始 →",
    recentEmpty: "尚未有 API 呼叫紀錄。前往「快速開始」即可 30 秒完成第一筆測試。",
    tokensUnit: "{n} tok",
    freeShort: "命中永久 $0",
    modelShareTitle: "模型佔比",
    missRatioLbl: "未命中輸入",
    freeRatioLbl: "快取命中免費 $0",
    chartTrendTitle: "每日用量趨勢",
    chartTrendCostTitle: "每日費用趨勢",
    modeUsage: "用量",
    modeCostShort: "費用",
    tokensWord: "tokens",
    hitsShort: "命中",
    callsShort: "次",
    heroProofLine: "命中輸入永久不計費，已為您直接省下 {v}",
    cmpInline: "官方 {o} vs 實付 {b}",
  },
  "zh-Hans": {
    title: "数据看板",
    proofTitle: "较官方节省",
    savedCompact: "近 30 日对比 DeepSeek 官方已省",
    freeSpotlight: "缓存命中输入 · 永久免费 $0",
    freeSavedSub: "免付省下 {v} · 不计入实付",
    freeHitRate: "{r}% 命中率",
    savedVsOfficial: "较官方已省",
    officialRatio: "DeepSeek 实付 {b} / 官方 {o}",
    billedTotal: "本期实付",
    billedSub: "仅计未命中输入与输出",
    calls: "调用次数",
    windowSub: "高峰 {p} · 离峰 {o}",
    passSub: "通行证抵扣 {n} 笔（{d} Deep 等值不计现金）",
    kimiNote: "另含 kimi-k3.2-flash 实付 {v}（独立计价，不计入官方折扣宣称）。",
    cmpOfficial: "DeepSeek 官方价",
    cmpOurs: "DeepSeek 实付",
    cmpNote: "仅 deepseek-v4.1-flash 纳入同窗口官方价对比（含中国法定节假日与调休）；缓存命中输入永久 $0。",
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
    chartCostTitle: "每日费用拆解",
    chartHitTitle: "每日命中免费量（Tokens）",
    modeCost: "费用拆解",
    modeHit: "命中免费量",
    miss: "未命中输入",
    out: "输出",
    hitFree: "缓存命中 · $0 免费",
    missTok: "未命中 Tokens",
    hitTok: "命中免费 Tokens",
    hasHitDot: "圆点表示当日有免费缓存命中",
    tipBilled: "实付合计",
    tipMiss: "未命中",
    tipOut: "输出",
    tipHitFree: "命中免费 ($0)",
    tipSaved: "免付省下",
    tipCalls: "调用",
    tabDay: "按日",
    tabModel: "按模型",
    tabKey: "按 API 密钥",
    tabReq: "逐笔明细",
    colDay: "日期 (UTC+8)",
    colModel: "模型",
    colKey: "API 密钥",
    colWhen: "时间",
    colInHit: "输入 / 命中",
    colReqs: "调用",
    colBillTok: "未命中 / 输出",
    colHitFree: "命中免费 ($0)",
    colTotal: "实付",
    colSaved: "较官方省下",
    colLat: "延迟",
    latSec: "{n} 秒",
    freeZero: "免费 $0",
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
    srcFreeHit: "命中免费 $0",
    srcPromoFree: "免费额度",
    formulaMiss: "未命中费用",
    formulaHit: "命中免费 ($0)",
    formulaOut: "输出费用",
    formulaTotal: "实付合计",
    formulaOfficial: "官方同窗口",
    formulaCacheSaved: "缓存命中省下",
    formulaKey: "API 密钥",
    fallbackHint: "当前使用备用读取，详细拆解可能受分页限制。",
    recentTitle: "最近 5 笔调用",
    recentKicker: "最近活动",
    viewAll: "查看全部 →",
    viewDetail: "查看明细 →",
    goQuick: "前往快速开始 →",
    recentEmpty: "尚未有 API 调用记录。前往「快速开始」即可 30 秒完成第一笔测试。",
    tokensUnit: "{n} tok",
    freeShort: "命中永久 $0",
    modelShareTitle: "模型占比",
    missRatioLbl: "未命中输入",
    freeRatioLbl: "缓存命中免费 $0",
    chartTrendTitle: "每日用量趋势",
    chartTrendCostTitle: "每日费用趋势",
    modeUsage: "用量",
    modeCostShort: "费用",
    tokensWord: "tokens",
    hitsShort: "命中",
    callsShort: "次",
    heroProofLine: "命中输入永久不计费，已为您直接省下 {v}",
    cmpInline: "官方 {o} vs 实付 {b}",
  },
  en: {
    title: "Usage",
    proofTitle: "Saved vs official",
    savedCompact: "Saved vs DeepSeek official (30d)",
    freeSpotlight: "Cache-hit input · Free forever ($0)",
    freeSavedSub: "Avoided {v} · $0 billed",
    freeHitRate: "{r}% hit rate",
    savedVsOfficial: "Saved vs official",
    officialRatio: "DeepSeek billed {b} / official {o}",
    billedTotal: "Total billed",
    billedSub: "Miss input + output only",
    calls: "Calls",
    windowSub: "Peak {p} · Off-peak {o}",
    passSub: "{n} pass-waived calls ({d} Deep eq.)",
    kimiNote: "Plus {v} billed on kimi-k3.2-flash (excluded from official discount claim).",
    cmpOfficial: "DeepSeek official",
    cmpOurs: "DeepSeek billed",
    cmpNote: "Only deepseek-v4.1-flash is compared against official window rates (incl. CN public holidays); cache hits are permanently $0.",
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
    chartCostTitle: "Daily cost breakdown",
    chartHitTitle: "Daily free cache hits (Tokens)",
    modeCost: "Cost",
    modeHit: "Free hits",
    miss: "Miss input",
    out: "Output",
    hitFree: "Cache hit · $0 free",
    missTok: "Miss tokens",
    hitTok: "Free hit tokens",
    hasHitDot: "Dot marks days with free cache hits",
    tipBilled: "Billed",
    tipMiss: "Miss",
    tipOut: "Output",
    tipHitFree: "Free hit ($0)",
    tipSaved: "Avoided",
    tipCalls: "Calls",
    tabDay: "By day",
    tabModel: "By model",
    tabKey: "By key",
    tabReq: "Requests",
    colDay: "Day (UTC+8)",
    colModel: "Model",
    colKey: "API key",
    colWhen: "Time",
    colInHit: "In / Hit",
    colReqs: "Calls",
    colBillTok: "Miss / Output",
    colHitFree: "Free hits ($0)",
    colTotal: "Billed",
    colSaved: "Saved",
    colLat: "Latency",
    latSec: "{n}s",
    freeZero: "$0 free",
    empty: "No usage records for this filter.",
    loading: "Loading usage…",
    loadErr: "Could not load usage details. Please try again.",
    prev: "Prev",
    next: "Next",
    pageInfo: "Page {p} / {tp} · {t} rows",
    copyId: "Copy Request ID",
    copied: "Copied",
    srcPayg: "Pay-as-you-go",
    srcPass: "Pass waived",
    srcFreeHit: "Free hit $0",
    srcPromoFree: "Free credit",
    formulaMiss: "Miss cost",
    formulaHit: "Free hit ($0)",
    formulaOut: "Output cost",
    formulaTotal: "Billed total",
    formulaOfficial: "Official window",
    formulaCacheSaved: "Cache avoided",
    formulaKey: "API key",
    fallbackHint: "Using fallback feed; detailed rows may be page-capped.",
    recentTitle: "Recent 5 calls",
    recentKicker: "Recent activity",
    viewAll: "View all →",
    viewDetail: "Breakdown →",
    goQuick: "Open Quick Start →",
    recentEmpty: "No API calls yet. Open Quick Start to run your first test in 30 seconds.",
    tokensUnit: "{n} tok",
    freeShort: "Free hits $0",
    modelShareTitle: "By model",
    missRatioLbl: "Miss input",
    freeRatioLbl: "Free cache hit $0",
    chartTrendTitle: "Daily usage trend",
    chartTrendCostTitle: "Daily cost trend",
    modeUsage: "Tokens",
    modeCostShort: "Cost",
    tokensWord: "tokens",
    hitsShort: "hit",
    callsShort: "calls",
    heroProofLine: "Cache-hit input is permanently $0 — avoided {v}",
    cmpInline: "Official {o} vs billed {b}",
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

export function fmtUnit(usd, unit) {
  const v = Number(usd || 0);
  if (unit === "usd") {
    const d = v > 0 && v < 0.01 ? 4 : v > 0 && v < 1 ? 3 : 2;
    return `$${v.toFixed(d)}`;
  }
  const deep = v / 0.1;
  const d = deep > 0 && deep < 0.01 ? 4 : 2;
  return `${deep.toFixed(d)} Deep`;
}

function fmtAxisUnit(usd, unit) {
  const v = Number(usd || 0);
  if (v <= 0) return unit === "usd" ? "$0" : "0";
  if (unit === "usd") {
    return v < 0.01 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`;
  }
  const deep = v / 0.1;
  return deep < 0.1 ? deep.toFixed(2) : deep < 10 ? deep.toFixed(1) : Math.round(deep).toString();
}

function fmtTokCompact(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(v >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(v));
}

function fmtInt(n) {
  return Math.max(0, Math.round(Number(n) || 0)).toLocaleString("en-US");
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
  if (row?.avg_latency_ms != null && Number(row.avg_latency_ms) > 0) return Number(row.avg_latency_ms) / 1000;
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

/**
 * Compute consistent DeepSeek-only comparison math so `official - dsBilled === saved` always holds.
 */
export function deriveComparison(data) {
  const s = data?.savings || {};
  const t = data?.totals || {};
  const offUsd = Math.max(0, Number(s.deepseek_official_usd || 0));
  const savedOffUsd = Math.max(0, Number(s.saved_vs_official_usd || 0));
  const dsBilledUsd = offUsd > 0 ? Math.max(0, offUsd - savedOffUsd) : 0;
  const totalBilledUsd = Math.max(0, Number(t.billed_usd || 0));
  const otherBilledUsd = offUsd > 0 ? Math.max(0, totalBilledUsd - dsBilledUsd) : totalBilledUsd;
  const missUsd = Math.max(0, Number(t.miss_usd || 0));
  const outUsd = Math.max(0, Number(t.out_usd || 0));
  const missShare = missUsd + outUsd > 0 ? missUsd / (missUsd + outUsd) : 0.5;
  return {
    offUsd,
    savedOffUsd,
    savedOffPct: Number(s.saved_vs_official_pct || 0),
    dsBilledUsd,
    totalBilledUsd,
    otherBilledUsd,
    missShare,
    outShare: 1 - missShare,
    cacheAvoidedUsd: Math.max(0, Number(s.saved_vs_nocache_usd || 0)),
    hitTokens: Math.max(0, Number(t.hit_tokens || 0)),
    hitRatePct: Number(t.hit_rate_pct || 0),
  };
}

function buildUnitToggle(unit, onChange) {
  return el("div", { class: "cd-usg-seg cd-usg-seg--sm", role: "group", "aria-label": "Unit" }, [
    el("button", {
      type: "button",
      class: unit === "deep" ? "is-on" : "",
      text: "Deep",
      on: { click: () => { if (unit !== "deep") onChange("deep"); } },
    }),
    el("button", {
      type: "button",
      class: unit === "usd" ? "is-on" : "",
      text: "USD",
      on: { click: () => { if (unit !== "usd") onChange("usd"); } },
    }),
  ]);
}

function buildComparisonNode(cmp, unit, { showNote = true } = {}) {
  if (cmp.offUsd <= 0) return null;
  const maxBar = Math.max(cmp.offUsd, cmp.dsBilledUsd, 1e-9);
  const offPct = (cmp.offUsd / maxBar) * 100;
  const dsPct = (cmp.dsBilledUsd / maxBar) * 100;
  const noteParts = [tr("cmpNote")];
  if (cmp.otherBilledUsd >= 0.0005) {
    noteParts.push(tr("kimiNote", { v: fmtUnit(cmp.otherBilledUsd, unit) }));
  }

  return el("div", { class: "cd-usg-cmp" }, [
    el("div", { class: "cd-usg-cmp__row" }, [
      el("span", { class: "cd-usg-cmp__name", text: tr("cmpOfficial") }),
      el("div", { class: "cd-usg-cmp__track" }, [
        el("div", { class: "cd-usg-cmp__fill cd-usg-cmp__fill--off", style: `width:${offPct}%` }),
      ]),
      el("span", { class: "cd-usg-cmp__num", text: fmtUnit(cmp.offUsd, unit) }),
    ]),
    el("div", { class: "cd-usg-cmp__row" }, [
      el("span", { class: "cd-usg-cmp__name", text: tr("cmpOurs") }),
      el("div", { class: "cd-usg-cmp__track" }, [
        el("div", { class: "cd-usg-cmp__fill cd-usg-cmp__fill--miss", style: `width:${dsPct * cmp.missShare}%` }),
        el("div", { class: "cd-usg-cmp__fill cd-usg-cmp__fill--out", style: `width:${dsPct * cmp.outShare}%` }),
      ]),
      el("span", { class: "cd-usg-cmp__num", text: fmtUnit(cmp.dsBilledUsd, unit) }),
    ]),
    showNote ? el("p", { class: "cd-usg-cmp__foot", text: noteParts.join(" ") }) : null,
  ]);
}

/**
 * Compact Saved vs Official card for `/console/#dash`.
 */
export function mountSavingsProofCard(container, { range = "30d", apiBase = "/api/pay/usage", onOpenUsage, onSummary } = {}) {
  if (!container) return { refresh: async () => {} };
  let unit = "deep";
  let lastData = null;

  const paint = () => {
    container.replaceChildren();
    if (!lastData) return;
    const cmp = deriveComparison(lastData);
    const t = lastData.totals || {};
    const card = el("section", { class: "cd-proof-v2", "aria-label": tr("proofTitle") }, [
      el("div", { class: "cd-proof-v2__head" }, [
        el("h3", { text: tr("proofTitle") }),
        buildUnitToggle(unit, (next) => { unit = next; paint(); }),
      ]),
      el("div", { class: "cd-proof-v2__hero" }, [
        el("span", { class: "cd-proof-v2__big", text: fmtUnit(cmp.savedOffUsd, unit) }),
        cmp.savedOffPct > 0
          ? el("span", { class: "cd-proof-v2__pct", text: `-${cmp.savedOffPct}%` })
          : null,
        el("span", { class: "cd-usg-metric__sub", text: tr("savedCompact") }),
      ]),
      cmp.hitTokens > 0
        ? el("span", { class: "cd-proof-v2__free", text: `${tr("freeShort")} · ${fmtTokCompact(cmp.hitTokens)} tok · ${tr("freeSavedSub", { v: fmtUnit(cmp.cacheAvoidedUsd, unit) })}` })
        : null,
      buildComparisonNode(cmp, unit, { showNote: false }),
      el("div", { class: "cd-proof-v2__foot" }, [
        el("span", { text: `${fmtInt(t.requests)} ${tr("colReqs")}` }),
        onOpenUsage
          ? el("button", { type: "button", class: "cd-usg-btn cd-usg-btn--sm cd-usg-btn--ghost", text: tr("viewDetail"), on: { click: () => onOpenUsage() } })
          : null,
      ]),
    ]);
    container.appendChild(card);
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
 * Compact Recent 5 Calls card for `/console/#dash`.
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
        el("th", { text: tr("colWhen") }),
        el("th", { class: "is-num", text: tr("colInHit") }),
        el("th", { class: "is-num", text: tr("colTotal") }),
        el("th", { class: "is-num", text: tr("colLat") }),
      ]),
    ]);
    const tbody = el("tbody");
    for (const r of items.slice(0, limit)) {
      const tShort = (() => {
        try {
          const d = new Date(r.at || r.when);
          const pad = (n) => String(n).padStart(2, "0");
          return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
        } catch {
          return "";
        }
      })();
      const missTok = Math.max(0, Number(r.miss_tokens || 0));
      const hitTok = Math.max(0, Number(r.hit_tokens || 0));
      const totalIn = missTok + hitTok;
      const hitPct = totalIn > 0 ? Math.round((hitTok / totalIn) * 100) : 0;
      const inHitText = totalIn > 0 ? `${fmtTokCompact(totalIn)} / ${hitPct}%` : "—";
      tbody.appendChild(
        el("tr", {}, [
          el("td", {}, [
            el("div", { class: "cd-mono-num", style: "font-size:13px", text: r.model || "—" }),
          ]),
          el("td", { class: "cd-subtle cd-mono-num", style: "font-size:12.5px;white-space:nowrap", text: tShort || "—" }),
          el("td", { class: "is-num cd-mono-num", style: "font-size:12.5px;white-space:nowrap", text: inHitText }),
          el("td", { class: "is-num cd-mono-num", style: "font-size:13px;white-space:nowrap", text: fmtUnit(r.total_usd, "deep") }),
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
 * Full flat editorial `#usage` workbench (usg-v2-01).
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
    chartMode: "hit",
    unit: "deep",
    page: 1,
    pageSize: 50,
    expandedId: null,
    summary: null,
    reqs: null,
    loading: false,
    error: null,
  };

  const root = el("div", { class: "cd-usg" });
  let tipEl = document.querySelector("[data-cd-usg-tip]");
  if (!tipEl) {
    tipEl = el("div", { class: "cd-usg-tip", hidden: true, role: "tooltip", "data-cd-usg-tip": "1" });
    document.body.appendChild(tipEl);
  }
  container.replaceChildren(root);
  let lastChartKey = "";
  let prevTabMetric = null;

  const hideTip = () => {
    tipEl.classList.remove("is-vis");
    tipEl.hidden = true;
  };

  const showTip = (ev, d) => {
    const rows = [
      el("strong", { text: String(d.day || "") }),
    ];
    if (state.chartMode === "cost") {
      rows.push(el("div", { class: "cd-usg-tip__row" }, [el("span", { text: tr("tipMiss") }), el("span", { text: fmtUnit(d.miss_usd, state.unit) })]));
      rows.push(el("div", { class: "cd-usg-tip__row" }, [el("span", { text: tr("tipOut") }), el("span", { text: fmtUnit(d.out_usd, state.unit) })]));
      rows.push(el("div", { class: "cd-usg-tip__row is-free" }, [el("span", { text: tr("tipHitFree") }), el("span", { text: `${fmtTokCompact(d.hit_tokens)} tok` })]));
      if (Number(d.saved_vs_nocache_usd || 0) > 0) {
        rows.push(el("div", { class: "cd-usg-tip__row is-free" }, [el("span", { text: tr("tipSaved") }), el("span", { text: fmtUnit(d.saved_vs_nocache_usd, state.unit) })]));
      }
      rows.push(el("div", { class: "cd-usg-tip__row is-total" }, [el("span", { text: tr("tipBilled") }), el("span", { text: fmtUnit(d.billed_usd, state.unit) })]));
    } else {
      rows.push(el("div", { class: "cd-usg-tip__row is-free" }, [el("span", { text: tr("hitTok") }), el("span", { text: `${fmtInt(d.hit_tokens)} ($0)` })]));
      rows.push(el("div", { class: "cd-usg-tip__row" }, [el("span", { text: tr("missTok") }), el("span", { text: fmtInt(d.miss_tokens) })]));
      if (Number(d.saved_vs_nocache_usd || 0) > 0) {
        rows.push(el("div", { class: "cd-usg-tip__row is-free" }, [el("span", { text: tr("tipSaved") }), el("span", { text: fmtUnit(d.saved_vs_nocache_usd, state.unit) })]));
      }
      rows.push(el("div", { class: "cd-usg-tip__row is-total" }, [el("span", { text: tr("tipCalls") }), el("span", { text: fmtInt(d.requests) })]));
    }
    tipEl.replaceChildren(...rows);
    tipEl.hidden = false;
    requestAnimationFrame(() => tipEl.classList.add("is-vis"));
    const rect = ev.currentTarget.getBoundingClientRect();
    const tw = tipEl.offsetWidth || 200;
    const th = tipEl.offsetHeight || 120;
    // Place beside the hovered column so chart legend & mode controls stay unobstructed.
    let x = rect.right + 12;
    if (x + tw > window.innerWidth - 12) {
      x = rect.left - tw - 12;
    }
    x = Math.max(12, Math.min(window.innerWidth - tw - 12, x));
    let y = rect.top + Math.max(24, rect.height * 0.45) - th / 2;
    y = Math.max(rect.top + 8, Math.min(window.innerHeight - th - 12, y));
    tipEl.style.left = `${Math.round(x)}px`;
    tipEl.style.top = `${Math.round(y)}px`;
  };

  const loadAll = async ({ keepPage = false } = {}) => {
    hideTip();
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
    const a = el("a", { href: url, download: `cachedeep-usage-${state.range}.csv` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const buildFilterBar = () => {
    const bar = el("div", { class: "cd-usg-filters" });
    const rangeSeg = el("div", { class: "cd-usg-seg", role: "group" });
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
          class: state.range === val ? "is-on" : "",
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
    bar.appendChild(rangeSeg);

    if (state.range === "custom") {
      const fromIn = el("input", {
        type: "date",
        class: "cd-usg-date",
        value: state.from || state.summary?.from || "",
        on: { change: (e) => { state.from = e.target.value; } },
      });
      const toIn = el("input", {
        type: "date",
        class: "cd-usg-date",
        value: state.to || state.summary?.to || "",
        on: { change: (e) => { state.to = e.target.value; } },
      });
      bar.appendChild(
        el("div", { class: "cd-usg-filters__dates" }, [
          fromIn,
          toIn,
          el("button", { type: "button", class: "cd-usg-btn", text: tr("apply"), on: { click: () => void loadAll() } }),
        ])
      );
    }

    const modelSel = el("select", {
      class: "cd-usg-select",
      "aria-label": tr("colModel"),
      on: { change: (e) => { state.model = e.target.value; void loadAll(); } },
    }, [
      el("option", { value: "all", selected: state.model === "all", text: tr("allModels") }),
      el("option", { value: "deepseek-v4.1-flash", selected: state.model === "deepseek-v4.1-flash", text: "deepseek-v4.1-flash" }),
      el("option", { value: "kimi-k3.2-flash", selected: state.model === "kimi-k3.2-flash", text: "kimi-k3.2-flash" }),
    ]);

    const keySel = el("select", {
      class: "cd-usg-select",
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
    bar.append(modelSel, keySel);

    if (state.tab === "req") {
      bar.appendChild(
        el("select", {
          class: "cd-usg-select",
          "aria-label": tr("allCache"),
          on: { change: (e) => { state.cache = e.target.value; void loadAll(); } },
        }, [
          el("option", { value: "all", selected: state.cache === "all", text: tr("allCache") }),
          el("option", { value: "hit", selected: state.cache === "hit", text: tr("cacheHit") }),
          el("option", { value: "miss", selected: state.cache === "miss", text: tr("cacheMiss") }),
        ])
      );
    }
    return bar;
  };

  const buildHeroV2 = (summary) => {
    const cmp = deriveComparison(summary);
    const t = summary?.totals || {};
    const missTok = Math.max(0, Number(t.miss_tokens || 0));
    const hitTok = Math.max(0, Number(cmp.hitTokens || 0));
    const inSum = missTok + hitTok;
    const hitPct = inSum > 0 ? Math.round((hitTok / inSum) * 100) : 0;
    const missPct = inSum > 0 ? 100 - hitPct : 0;
    const callSubParts = [tr("windowSub", { p: fmtInt(t.peak_requests), o: fmtInt(t.off_peak_requests) })];
    if (Number(t.pass_waived_requests || 0) > 0) {
      callSubParts.push(tr("passSub", { n: fmtInt(t.pass_waived_requests), d: Number(t.pass_waived_deep || 0).toFixed(2) }));
    }

    const ratioBar = el("div", { class: "cd-usg-v2-ratio" }, [
      el("div", { class: "cd-usg-v2-ratio__meta" }, [
        el("span", { class: "is-miss", text: `${missPct}%` }),
        el("span", { class: "is-hit", text: `${hitPct}%` }),
      ]),
      el("div", { class: "cd-usg-v2-ratio__track", role: "img", "aria-label": `${tr("missRatioLbl")} ${missPct}%, ${tr("freeRatioLbl")} ${hitPct}%` }, [
        el("i", { class: "is-miss", style: `width:${missPct}%` }),
        el("i", { class: "is-hit", style: `width:${hitPct}%` }),
      ]),
      el("div", { class: "cd-usg-v2-ratio__lbls" }, [
        el("span", { text: tr("missRatioLbl") }),
        el("span", { text: tr("freeRatioLbl") }),
      ]),
    ]);

    const leftSpot = el("div", { class: "cd-usg-v2-spot" }, [
      el("span", { class: "cd-usg-metric__label" }, [el("i", { class: "cd-usg-dot", "aria-hidden": "true" }), tr("freeSpotlight")]),
      el("div", { class: "cd-usg-v2-spot__valrow" }, [
        el("strong", { class: "cd-usg-v2-spot__val", text: fmtInt(hitTok) }),
        el("span", { class: "cd-usg-v2-spot__unit", text: tr("tokensWord") }),
        el("span", { class: "cd-usg-metric__tag", text: tr("freeHitRate", { r: cmp.hitRatePct.toFixed(1) }) }),
      ]),
      el("p", { class: "cd-usg-v2-spot__sub", text: tr("heroProofLine", { v: fmtUnit(cmp.cacheAvoidedUsd, state.unit) }) }),
      ratioBar,
    ]);

    const rightStack = el("div", { class: "cd-usg-v2-stack" }, [
      el("div", { class: "cd-usg-v2-row" }, [
        el("span", { class: "cd-usg-metric__label", text: tr("savedVsOfficial") }),
        el("div", { class: "cd-usg-v2-row__r" }, [
          el("div", { class: "cd-usg-v2-row__val" }, [
            el("strong", { text: fmtUnit(cmp.savedOffUsd, state.unit) }),
            cmp.savedOffPct > 0 ? el("span", { class: "cd-usg-metric__tag", text: `-${cmp.savedOffPct}%` }) : null,
          ]),
          el("span", { class: "cd-usg-v2-row__sub", text: cmp.offUsd > 0 ? tr("cmpInline", { o: fmtUnit(cmp.offUsd, state.unit), b: fmtUnit(cmp.dsBilledUsd, state.unit) }) : "—" }),
        ]),
      ]),
      el("div", { class: "cd-usg-v2-row" }, [
        el("span", { class: "cd-usg-metric__label", text: tr("billedTotal") }),
        el("div", { class: "cd-usg-v2-row__r" }, [
          el("strong", { class: "cd-usg-v2-row__num", text: fmtUnit(cmp.totalBilledUsd, state.unit) }),
          el("span", { class: "cd-usg-v2-row__sub", text: tr("billedSub") }),
        ]),
      ]),
      el("div", { class: "cd-usg-v2-row" }, [
        el("span", { class: "cd-usg-metric__label", text: tr("calls") }),
        el("div", { class: "cd-usg-v2-row__r" }, [
          el("strong", { class: "cd-usg-v2-row__num", text: fmtInt(t.requests) }),
          el("span", { class: "cd-usg-v2-row__sub", text: callSubParts.join(" · ") }),
        ]),
      ]),
    ]);

    return el("section", { class: "cd-usg-v2-hero" }, [leftSpot, rightStack]);
  };

  const buildModelShareV2 = (byModel) => {
    const rows = Array.isArray(byModel) ? byModel : [];
    const wrap = el("aside", { class: "cd-usg-v2-models" }, [
      el("h3", { class: "cd-usg-chart__title", text: tr("modelShareTitle") }),
    ]);
    if (!rows.length) {
      wrap.appendChild(el("p", { class: "cd-usg-v2-row__sub", text: tr("empty") }));
      return wrap;
    }
    const list = el("div", { class: "cd-usg-v2-models__list" });
    for (const m of rows) {
      const mMiss = Math.max(0, Number(m.miss_tokens || 0));
      const mHit = Math.max(0, Number(m.hit_tokens || 0));
      const mSum = mMiss + mHit;
      const mHitPct = mSum > 0 ? Math.round((mHit / mSum) * 100) : 0;
      const mMissPct = mSum > 0 ? 100 - mHitPct : 0;
      const hitRateStr = mSum > 0 ? ((mHit / mSum) * 100).toFixed(1) : "0.0";
      list.appendChild(
        el("div", { class: "cd-usg-v2-model" }, [
          el("div", { class: "cd-usg-v2-model__top" }, [
            el("div", {}, [
              el("strong", { class: "cd-mono-num", text: String(m.model || "—") }),
              el("span", { class: "cd-usg-v2-row__sub", text: `${fmtInt(m.requests)} ${tr("callsShort")} · ${hitRateStr}% ${tr("hitsShort")}` }),
            ]),
            el("span", { class: "cd-usg-v2-model__cost cd-mono-num", text: fmtUnit(m.billed_usd, state.unit) }),
          ]),
          el("div", { class: "cd-usg-v2-ratio__track cd-usg-v2-ratio__track--sm" }, [
            el("i", { class: "is-hit", style: `width:${mHitPct}%` }),
            el("i", { class: "is-miss", style: `width:${mMissPct}%` }),
          ]),
        ])
      );
    }
    wrap.appendChild(list);
    return wrap;
  };

  const buildDailyChart = (byDay) => {
    const days = [...(byDay || [])].sort((a, b) => String(a.day || "").localeCompare(String(b.day || ""))).slice(-31);
    if (!days.length) return null;

    const isCost = state.chartMode === "cost";
    const rawMax = isCost
      ? Math.max(...days.map((d) => Number(d.miss_usd || 0) + Number(d.out_usd || 0)), 1e-6)
      : Math.max(...days.map((d) => Number(d.miss_tokens || 0) + Number(d.hit_tokens || 0)), 100);
    // Add 12% visual headroom so peak bars never clip the top gridline.
    const maxVal = rawMax * 1.12;
    const fmtTick = (v) => (isCost ? fmtAxisUnit(v, state.unit) : fmtTokCompact(v));

    const cols = el("div", { class: "cd-usg-cols", style: `--usg-days:${days.length}` });
    const xlabels = el("div", { class: "cd-usg-xlabels", style: `--usg-days:${days.length}` });
    const showStep = days.length > 14 ? Math.ceil(days.length / 9) : 1;

    days.forEach((d, idx) => {
      const col = el("button", {
        type: "button",
        class: "cd-usg-col",
        "aria-label": isCost
          ? `${d.day} ${fmtUnit(d.billed_usd, state.unit)}`
          : `${d.day} ${tr("hitTok")} ${fmtTokCompact(d.hit_tokens)}`,
        on: {
          mouseenter: (ev) => showTip(ev, d),
          mousemove: (ev) => showTip(ev, d),
          mouseleave: hideTip,
          focus: (ev) => showTip(ev, d),
          blur: hideTip,
        },
      });
      // Upward-only stacked bars rising cleanly from baseline 0 (no below-zero confusion).
      if (isCost) {
        const miss = Math.max(0, Number(d.miss_usd || 0));
        const out = Math.max(0, Number(d.out_usd || 0));
        const total = miss + out;
        if (total > 0) {
          const stackH = Math.max(3, (total / maxVal) * 100);
          col.appendChild(
            el("div", { class: "cd-usg-stack cd-usg-stack--up", style: `height:${stackH}%` }, [
              el("div", { class: "cd-usg-stack__out", style: `height:${(out / total) * 100}%` }),
              el("div", { class: "cd-usg-stack__miss", style: `height:${(miss / total) * 100}%` }),
            ])
          );
        }
        if (Number(d.hit_tokens || 0) > 0) {
          col.appendChild(el("span", { class: "cd-usg-hitmark", "aria-hidden": "true" }));
        }
      } else {
        const missTok = Math.max(0, Number(d.miss_tokens || 0));
        const hitTok = Math.max(0, Number(d.hit_tokens || 0));
        const total = missTok + hitTok;
        if (total > 0) {
          const stackH = Math.max(3, (total / maxVal) * 100);
          col.appendChild(
            el("div", { class: "cd-usg-stack cd-usg-stack--up", style: `height:${stackH}%` }, [
              hitTok > 0 ? el("div", { class: "cd-usg-stack__hit", style: `height:${(hitTok / total) * 100}%` }) : null,
              missTok > 0 ? el("div", { class: "cd-usg-stack__miss", style: `height:${(missTok / total) * 100}%` }) : null,
            ])
          );
        }
      }
      cols.appendChild(col);
      xlabels.appendChild(el("span", { text: idx % showStep === 0 || idx === days.length - 1 ? String(d.day || "").slice(5) : "" }));
    });

    const modeSeg = el("div", { class: "cd-usg-seg cd-usg-seg--sm", role: "group" }, [
      el("button", {
        type: "button",
        class: !isCost ? "is-on" : "",
        text: tr("modeUsage"),
        on: { click: () => { if (isCost) { state.chartMode = "hit"; hideTip(); paint(); } } },
      }),
      el("button", {
        type: "button",
        class: isCost ? "is-on" : "",
        text: tr("modeCostShort"),
        on: { click: () => { if (!isCost) { state.chartMode = "cost"; hideTip(); paint(); } } },
      }),
    ]);

    const chartKey = `${state.range}|${state.model}|${state.token_id}|${state.chartMode}|${state.unit}`;
    const shouldAnimateChart = chartKey !== lastChartKey;
    lastChartKey = chartKey;

    const chartSec = el("section", { class: `cd-usg-chart cd-usg-chart--v2${shouldAnimateChart ? " is-chart-enter" : ""}` }, [
      el("div", { class: "cd-usg-chart__head" }, [
        el("h3", { class: "cd-usg-chart__title", text: isCost ? tr("chartTrendCostTitle") : tr("chartTrendTitle") }),
        el("div", { class: "cd-usg-chart__controls" }, [modeSeg]),
      ]),
      el("div", { class: "cd-usg-plotwrap" }, [
        el("div", { class: "cd-usg-yaxis" }, [
          el("span", { text: fmtTick(maxVal) }),
          el("span", { text: fmtTick(maxVal / 2) }),
          el("span", { text: isCost ? (state.unit === "usd" ? "$0" : "0") : "0" }),
        ]),
        el("div", { class: "cd-usg-canvas" }, [
          el("div", { class: "cd-usg-stage", style: `--usg-days:${days.length}` }, [
            el("div", { class: "cd-usg-gridlines", "aria-hidden": "true" }, [
              el("div", { class: "cd-usg-gridline" }),
              el("div", { class: "cd-usg-gridline" }),
              el("div", { class: "cd-usg-gridline" }),
            ]),
            cols,
          ]),
          xlabels,
        ]),
      ]),
    ]);
    if (shouldAnimateChart) {
      setTimeout(() => chartSec.classList.remove("is-chart-enter"), 460);
    }
    return chartSec;
  };

  const buildHitFreeCell = (hitTok, isFree) => {
    const hasHit = hitTok > 0;
    return el("td", { class: `is-num is-hit-col${hasHit ? " has-hit" : ""}` }, [
      el("span", { class: "cd-usg-hitcell" }, [
        el("span", { class: hasHit ? "cd-usg-hitval" : "cd-usg-hitzero", text: hasHit ? fmtInt(hitTok) : "0" }),
        isFree && hasHit ? el("span", { class: "cd-usg-free-pill", text: tr("freeZero") }) : null,
      ]),
    ]);
  };

  const buildAggTable = (rows, firstLabel, firstKey) => {
    if (!rows?.length) return el("div", { class: "cd-usg-empty", text: tr("empty") });
    const thead = el("thead", {}, [
      el("tr", {}, [
        el("th", { text: firstLabel }),
        el("th", { class: "is-num", text: tr("colReqs") }),
        el("th", { class: "is-num", text: tr("colBillTok") }),
        el("th", { class: "is-num is-hit-col", text: tr("colHitFree") }),
        el("th", { class: "is-num", text: tr("colTotal") }),
        el("th", { class: "is-num", text: tr("colSaved") }),
        el("th", { class: "is-num", text: tr("colLat") }),
      ]),
    ]);
    const tbody = el("tbody");
    for (const r of rows) {
      const hitTok = Number(r.hit_tokens || 0);
      const isFree = !(Number(r.hit_usd || 0) > 0);
      tbody.appendChild(
        el("tr", {}, [
          el("td", {}, [el("code", { class: "cd-mono-num", text: String(r[firstKey] || "—") })]),
          el("td", { class: "is-num", text: fmtInt(r.requests) }),
          el("td", { class: "is-num", text: `${fmtTokCompact(r.miss_tokens)} / ${fmtTokCompact(r.out_tokens)}` }),
          buildHitFreeCell(hitTok, isFree),
          el("td", { class: "is-num", style: "font-weight:650", text: fmtUnit(r.billed_usd, state.unit) }),
          el("td", { class: "is-num" }, [
            el("span", { class: Number(r.saved_vs_official_usd || 0) > 0 ? "cd-usg-saved-txt" : "", text: fmtUnit(r.saved_vs_official_usd, state.unit) }),
          ]),
          latencyCell(r),
        ])
      );
    }
    return el("div", { class: "cd-usg-tablewrap" }, [el("table", { class: "cd-usg-table-v2" }, [thead, tbody])]);
  };

  const buildRequestsTable = () => {
    const data = state.reqs;
    const items = data?.items || [];
    if (!items.length) return el("div", { class: "cd-usg-empty", text: tr("empty") });
    const thead = el("thead", {}, [
      el("tr", {}, [
        el("th", { text: tr("colWhen") }),
        el("th", { text: tr("colModel") }),
        el("th", { class: "is-num", text: tr("colBillTok") }),
        el("th", { class: "is-num is-hit-col", text: tr("colHitFree") }),
        el("th", { class: "is-num", text: tr("colTotal") }),
        el("th", { class: "is-num", text: tr("colSaved") }),
        el("th", { class: "is-num", text: tr("colLat") }),
      ]),
    ]);
    const tbody = el("tbody");
    for (const r of items) {
      const badge = srcLabel(r.billing_source);
      const isOpen = state.expandedId === r.id;
      const hitTok = Number(r.hit_tokens || 0);
      const isFree = !(Number(r.hit_usd || 0) > 0);
      tbody.appendChild(
        el("tr", {
          class: "is-expandable",
          on: { click: () => { state.expandedId = isOpen ? null : r.id; paint(); } },
        }, [
          el("td", { class: "cd-mono-num", text: fmtWhen(r.when) }),
          el("td", {}, [el("code", { class: "cd-mono-num", text: r.model || "—" })]),
          el("td", { class: "is-num", text: `${fmtTokCompact(r.miss_tokens)} / ${fmtTokCompact(r.out_tokens)}` }),
          buildHitFreeCell(hitTok, isFree),
          el("td", { class: "is-num", style: "font-weight:650", text: fmtUnit(r.total_usd, state.unit) }),
          el("td", { class: "is-num" }, [
            el("span", { class: Number(r.saved_vs_official_usd || 0) > 0 ? "cd-usg-saved-txt" : "", text: fmtUnit(r.saved_vs_official_usd, state.unit) }),
          ]),
          latencyCell(r),
        ])
      );

      if (isOpen) {
        const copyBtn = r.request_id
          ? el("button", {
              type: "button",
              class: "cd-usg-btn cd-usg-btn--sm cd-usg-btn--ghost",
              text: tr("copyId"),
              on: {
                click: async (ev) => {
                  ev.stopPropagation();
                  try { await navigator.clipboard.writeText(r.request_id); } catch { /* ignore */ }
                  ev.currentTarget.textContent = tr("copied");
                  setTimeout(() => { ev.currentTarget.textContent = tr("copyId"); }, 1400);
                },
              },
            })
          : null;

        tbody.appendChild(
          el("tr", { class: "cd-usg-drawer" }, [
            el("td", { colspan: "7" }, [
              el("div", { class: "cd-usg-formula" }, [
                el("div", {}, [`${tr("formulaKey")}: `, el("strong", { text: r.token_name || "—" }), ` · ${badge.text}`]),
                el("div", { text: `${tr("formulaMiss")}: ${fmtInt(r.miss_tokens)} × $${r.unit_rates_per_1m?.miss_usd}/1M = ${fmtUnit(r.miss_usd, state.unit)}` }),
                el("div", { class: isFree ? "is-free" : "", text: `${tr("formulaHit")}: ${fmtInt(hitTok)} × $0 = ${fmtUnit(0, state.unit)}` }),
                el("div", { text: `${tr("formulaOut")}: ${fmtInt(r.out_tokens)} × $${r.unit_rates_per_1m?.out_usd}/1M = ${fmtUnit(r.out_usd, state.unit)}` }),
                el("div", {}, [`${tr("formulaTotal")}: `, el("strong", { text: fmtUnit(r.total_usd, state.unit) })]),
                r.official_usd != null
                  ? el("div", { text: `${tr("formulaOfficial")}: ${fmtUnit(r.official_usd, state.unit)} (${tr("colSaved")} ${fmtUnit(r.saved_vs_official_usd, state.unit)})` })
                  : null,
                el("div", { class: "is-free", text: `${tr("formulaCacheSaved")}: ${fmtUnit(r.saved_vs_nocache_usd, state.unit)}` }),
              ]),
              r.request_id
                ? el("div", { style: "display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap" }, [
                    el("code", { class: "cd-mono-num cd-subtle", style: "font-size:12.5px", text: r.request_id }),
                    copyBtn,
                  ])
                : null,
            ]),
          ])
        );
      }
    }

    const total = Number(data?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / state.pageSize));
    return el("div", {}, [
      el("div", { class: "cd-usg-tablewrap" }, [el("table", { class: "cd-usg-table-v2" }, [thead, tbody])]),
      el("div", { class: "cd-usg-pager" }, [
        el("span", { text: tr("pageInfo", { p: state.page, tp: totalPages, t: fmtInt(total) }) }),
        el("div", { style: "display:flex;gap:8px" }, [
          el("button", {
            type: "button",
            class: "cd-usg-btn cd-usg-btn--sm",
            disabled: state.page <= 1,
            text: tr("prev"),
            on: { click: () => { state.page -= 1; state.expandedId = null; void loadAll({ keepPage: true }); } },
          }),
          el("button", {
            type: "button",
            class: "cd-usg-btn cd-usg-btn--sm",
            disabled: state.page >= totalPages,
            text: tr("next"),
            on: { click: () => { state.page += 1; state.expandedId = null; void loadAll({ keepPage: true }); } },
          }),
        ]),
      ]),
    ]);
  };

  const paint = () => {
    root.replaceChildren();
    root.appendChild(
      el("div", { class: "cd-usg-head" }, [
        el("h2", { text: tr("title") }),
        el("div", { class: "cd-usg-head__actions" }, [
          buildUnitToggle(state.unit, (next) => { state.unit = next; hideTip(); paint(); }),
          el("button", { type: "button", class: "cd-usg-btn", text: tr("exportCsv"), on: { click: () => void downloadCsv() } }),
        ]),
      ])
    );

    root.appendChild(buildFilterBar());

    if (state.loading && !state.summary) {
      root.appendChild(el("div", { class: "cd-usg-empty", text: tr("loading") }));
      return;
    }
    if (state.error) {
      root.appendChild(el("div", { class: "cd-usg-empty", style: "color:var(--down)", text: tr("loadErr") }));
      return;
    }

    if (state.summary) {
      root.appendChild(buildHeroV2(state.summary));
      if (state.summary?.source === "api_fallback") {
        root.appendChild(el("p", { class: "cd-usg-cmp__foot", text: tr("fallbackHint") }));
      }
    }

    if (state.tab === "day") {
      const chart = buildDailyChart(state.summary?.by_day);
      const modelPanel = buildModelShareV2(state.summary?.by_model);
      root.appendChild(el("div", { class: "cd-usg-v2-vizsplit" }, [chart || el("div", { class: "cd-usg-empty", text: tr("empty") }), modelPanel]));
    }

    const tabs = el("div", { class: "cd-usg-tabs-v2 has-ind", role: "tablist" });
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
          class: state.tab === id ? "is-on" : "",
          "aria-selected": String(state.tab === id),
          text: label,
          on: {
            click: () => {
              state.tab = id;
              state.expandedId = null;
              hideTip();
              if (id === "req") void loadAll({ keepPage: true });
              else paint();
            },
          },
        })
      );
    }
    const tabInd = el("span", { class: "cd-rm-tab-ind", "aria-hidden": "true" });
    tabs.appendChild(tabInd);

    const records = el("section", { class: "cd-usg-records" }, [tabs]);
    if (state.tab === "day") records.appendChild(buildAggTable(state.summary?.by_day, tr("colDay"), "day"));
    else if (state.tab === "model") records.appendChild(buildAggTable(state.summary?.by_model, tr("colModel"), "model"));
    else if (state.tab === "key") records.appendChild(buildAggTable(state.summary?.by_key, tr("colKey"), "token_name"));
    else records.appendChild(buildRequestsTable());
    root.appendChild(records);

    // Position sliding underline smoothly from previous active tab metric.
    const activeBtn = tabs.querySelector("button.is-on");
    if (activeBtn) {
      const nextMetric = { x: activeBtn.offsetLeft, w: activeBtn.offsetWidth };
      if (prevTabMetric && (prevTabMetric.x !== nextMetric.x || prevTabMetric.w !== nextMetric.w)) {
        tabInd.style.transition = "none";
        tabInd.style.transform = `translateX(${prevTabMetric.x}px) scaleX(${prevTabMetric.w / 100})`;
        void tabInd.offsetWidth;
        tabInd.style.transition = "";
      }
      tabInd.style.transform = `translateX(${nextMetric.x}px) scaleX(${nextMetric.w / 100})`;
      prevTabMetric = nextMetric;
    }
  };

  void loadAll();

  return {
    refresh: async () => {
      if (state.expandedId != null || state.range === "custom" || (state.tab === "req" && state.page > 1)) return;
      await loadAll({ keepPage: true });
    },
  };
}

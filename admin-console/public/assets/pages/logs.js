import { RANGES, btn, can, card, compact, copy, dec, dialog, download, formDialog, h, int, kpi, kv, latencyClass, listView, mount, qs, search, select, table, time, timeSec, toLocalInput, toneClass } from "../ui.js?v=eco-log-01";
import { LOG_TYPE, customerLink, logPill, mono, routePill, sub } from "./shared.js?v=eco-log-01";

const chName = (l, channels = []) => {
  if (!l.channel) return "—";
  const src = l.sourceChannel || l.channel;
  const name = l.channelName || channels.find((c) => c.id === src)?.name || `#${src}`;
  return src !== l.channel ? `${name} · Kimi` : name;
};
export const logsHref = (f) => `#/logs${qs(f)}`;

export function logDrawer(l, channels = []) {
  dialog(`日誌 #${l.id}`, h("div", { class: "stack" },
    card("請求", kv([
      ["時間", `${timeSec(l.at)} HKT`], ["類型", logPill(l.type)], ["客戶", customerLink(l.userId, l.username)], ["金鑰", l.token ? `${l.token}${l.tokenId ? `（#${l.tokenId}）` : ""}` : "—"],
      ["模型", mono(l.publicModel || l.model || "—")], ["上游模型", mono(l.ecoUse === "eco" ? "Eco 路由" : (l.upstreamModel || "—"))], ["路由", routePill(l.route)],
      l.ecoUse === "eco" && ["Eco 使用", "是"],
      l.ecoUse === "full" && ["Eco 使用", "否"],
      l.ecoUse === "unknown" && ["Eco 使用", "未知。無法與路由紀錄穩妥對上，故不推定。"],
      l.ecoUse === "eco" && ["省下計劃額度", l.planCreditSaved == null ? "未知" : `${dec(l.planCreditSaved, 6)}`],
      l.ecoUse === "eco" && l.planMultipliers && ["比較基準", `同一牌價 × 完整路由 ${l.planMultipliers.full}×，對照 Eco ${l.planMultipliers.eco}×。此為 OpenDesign 計劃額度，不是 Deep。`],
      ["渠道", l.channel ? `#${l.channel} ${chName(l, channels)}` : "—"],
      l.tries?.length > 1 && ["重試經過", l.tries.map((c) => `#${c}`).join(" → ")],
      l.streamError && ["串流中斷", h("span", { class: "neg" }, l.streamError)], ["群組", l.group || "—"], ["IP", l.ip || "—"],
      ["請求 ID", h("span", { class: "row", style: { justifyContent: "flex-end" } }, mono(l.requestId || "—"), l.requestId ? btn("複製", () => copy(l.requestId), { sm: true }) : null)],
      l.upstreamRequestId && ["上游請求 ID", mono(l.upstreamRequestId)],
    ])),
    l.type === 2 ? card("用量與計費", kv([
      ["輸入 tokens", int(l.prompt)], ["快取命中", int(l.cache)], ["輸出 tokens", int(l.completion)],
      ["計費", `${dec(l.deep, 4)} Deep`], ["其中快取", `${dec(l.cacheDeep, 4)} Deep`],
      ["客戶扣費說明", "Deep 是客戶扣費，不是 Eco 省下的額度。"],
      ["耗時", `${l.seconds} 秒`], ["首字延遲", l.ttftMs == null ? "—" : `${int(l.ttftMs)} ms`], ["串流", l.stream ? "是" : "否"],
      l.ratios && ["倍率", `模型 ${l.ratios.model} · 輸出 ${l.ratios.completion} · 快取 ${l.ratios.cache} · 群組 ${l.ratios.group}`],
    ])) : null,
    l.statusCode || l.errorCode ? card("錯誤", kv([["狀態碼", l.statusCode || "—"], ["錯誤代碼", l.errorCode || "—"]])) : null,
    l.content ? h("pre", { class: "logbox" }, l.content) : null,
  ), { drawer: true });
}

export const logCols = (channels = [], withUser = true) => [
  { t: "時間", cls: "nowrap", f: (l) => timeSec(l.at) },
  { t: "類型", f: (l) => logPill(l.type) },
  withUser && { t: "客戶", f: (l) => [customerLink(l.userId, l.username), sub(l.token)] },
  { t: "模型", f: (l) => (l.model ? [h("span", { class: "mono" }, l.publicModel || l.model), l.ecoUse === "eco" ? sub("Eco 路由") : l.upstreamModel && l.upstreamModel !== l.publicModel ? sub(`→ ${l.upstreamModel}`) : null] : "—") },
  { t: "路由", f: (l) => routePill(l.route) },
  { t: "省下計劃額度", r: true, f: (l) => (l.ecoUse === "eco" ? (l.planCreditSaved == null ? "未知" : dec(l.planCreditSaved, 6)) : "—") },
  { t: "渠道", hide: true, f: (l) => [chName(l, channels), l.tries?.length > 1 ? sub(`重試 ${l.tries.length - 1} 次`) : null] },
  { t: "輸入 / 輸出", r: true, f: (l) => (l.type === 2 ? [`${int(l.prompt)} / ${int(l.completion)}`, l.cache ? sub(`快取 ${int(l.cache)}`) : null] : "—") },
  { t: "Deep", r: true, f: (l) => (l.deep ? dec(l.deep, 4) : "—") },
  { t: "耗時", r: true, f: (l) => (l.type === 2 ? h("span", { class: toneClass(latencyClass(l.seconds)) }, `${l.seconds} 秒`) : "—") },
  { t: "內容", hide: true, f: (l) => (l.content ? h("span", { class: "ellipsis", title: l.content }, l.content) : "—") },
];

export const compactLogCols = [
  { t: "時間", cls: "nowrap", f: (l) => time(l.at).slice(5) },
  { t: "類型", f: (l) => logPill(l.type) },
  { t: "模型", f: (l) => [h("span", { class: "mono nowrap" }, l.publicModel || l.model || "—"), l.channel ? sub(chName(l)) : null] },
  { t: "結果", f: (l) => (l.type === 2 ? [`${dec(l.deep, 4)} Deep`, sub(`${l.seconds} 秒 · ${int(l.prompt)} / ${int(l.completion)}`)] : h("span", { class: "wrap-any sm-t" }, l.content || l.errorCode || "—")) },
];

const chip = (text, off) => h("button", { type: "button", class: "btn sm", title: "移除此篩選", onclick: off }, `${text} ✕`);

export default async function (ctx) {
  const stats = h("div");
  const list = listView(ctx, {
    path: "/logs",
    defaults: { range: "24h", type: "", channel: "", model: "", user: "", q: "", from: "", to: "", min: "", max: "", error: "", status: "", flag: "", scope: "", sort: "" },
    filters: (f, set, d) => [
      search(f.q, (v) => set({ q: v }, false), "搜尋客戶、金鑰、請求 ID 或內容"),
      select(f.from || f.to ? [["custom", "自訂時段"], ...RANGES] : RANGES, f.from || f.to ? "custom" : f.range, (v) => set({ range: v, from: "", to: "" }), { "aria-label": "時間範圍" }),
      select([["", "全部類型"], ...Object.entries(LOG_TYPE).map(([k, [l]]) => [k, l])], f.type, (v) => set({ type: v }), { "aria-label": "類型" }),
      select([["", "全部模型"], ...(d?.models || []).map((m) => [m.name, m.label])], f.model, (v) => set({ model: v }), { "aria-label": "模型" }),
      select([["", "全部渠道"], ...(d?.channels || []).map((c) => [c.id, c.name])], f.channel, (v) => set({ channel: v }), { "aria-label": "渠道" }),
      select([["", "全部帳號"], ["customers", "只看客戶"]], f.scope, (v) => set({ scope: v }), { "aria-label": "帳號範圍" }),
      select([["", "最新優先"], ["slow", "最慢優先"]], f.sort, (v) => set({ sort: v }), { "aria-label": "排序" }),
      btn("進階篩選", () => formDialog("進階篩選", [
        { k: "from", label: "開始時間（HKT）", type: "datetime-local", value: toLocalInput(f.from) },
        { k: "to", label: "結束時間（HKT）", type: "datetime-local", value: toLocalInput(f.to) },
        { k: "min", label: "最短耗時（秒）", type: "number", min: 0, step: 1, value: f.min },
        { k: "max", label: "最長耗時（秒）", type: "number", min: 0, step: 1, value: f.max },
        { k: "flag", label: "異常", type: "select", value: f.flag, options: [["", "不限"], ["retried", "有重試"], ["stream", "串流中斷"]] },
        { k: "error", label: "錯誤代碼", value: f.error },
      ], (v) => {
        if (v.from && v.to && v.from >= v.to) throw new Error("結束時間必須晚於開始時間");
        set(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x == null ? "" : String(x)])));
      }, { ok: "套用" })),
      f.user ? chip(`客戶 ${d?.user?.username || `#${f.user}`}`, () => set({ user: "" })) : null,
      f.from || f.to ? chip(`${f.from ? time(f.from) : "…"} 至 ${f.to ? time(f.to) : "現在"}`, () => set({ from: "", to: "" })) : null,
      f.min || f.max ? chip(`耗時 ${f.min || 0}${f.max ? `–${f.max}` : "+"} 秒`, () => set({ min: "", max: "" })) : null,
      f.error ? chip(`錯誤 ${f.error}`, () => set({ error: "" })) : null,
      f.status ? chip(`狀態碼 ${f.status}`, () => set({ status: "" })) : null,
      f.flag ? chip(f.flag === "retried" ? "有重試" : "串流中斷", () => set({ flag: "" })) : null,
      h("span", { class: "grow" }),
      can("operator") ? download("匯出 CSV", () => `/logs/export${qs(f)}`) : null,
    ],
    onData: (d, f) => {
      const s = d.stats;
      mount(stats, h("div", { class: "grid g4" },
        kpi(f.scope === "customers" ? "客戶請求" : "請求（含內部）", int(s.requests), s.rpm != null ? `平均每分鐘 ${dec(s.rpm, 2)} 次` : ""),
        kpi("錯誤", int(s.errors), s.requests + s.errors ? `錯誤率 ${((s.errors / (s.requests + s.errors)) * 100).toFixed(2)}%` : "", s.errors ? "neg" : ""),
        kpi("計費", `${dec(s.deep)} Deep`, `${compact(s.tokens)} tokens`),
        kpi("使用客戶", int(s.users))));
    },
    render: (d) => table(logCols(d.channels), d.items, { onRow: (l) => logDrawer(l, d.channels), emptyText: "沒有符合條件的日誌", dense: true }),
  });
  ctx.show(stats, list.el);
  await list.load();
}

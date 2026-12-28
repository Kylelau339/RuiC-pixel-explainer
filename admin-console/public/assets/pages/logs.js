import { RANGES, btn, can, card, compact, copy, dec, dialog, download, h, int, kpi, kv, latencyClass, listView, mount, qs, search, select, table, timeSec, toneClass } from "../ui.js";
import { LOG_TYPE, customerLink, logPill, mono, routePill, sub } from "./shared.js";

export function logDrawer(l, channels = []) {
  const ch = channels.find((c) => c.id === l.channel);
  dialog(`日誌 #${l.id}`, h("div", { class: "stack" },
    card("請求", kv([
      ["時間", `${timeSec(l.at)} HKT`], ["類型", logPill(l.type)], ["客戶", customerLink(l.userId, l.username)], ["金鑰", l.token ? `${l.token}${l.tokenId ? `（#${l.tokenId}）` : ""}` : "—"],
      ["模型", mono(l.publicModel || l.model || "—")], ["上游模型", mono(l.upstreamModel || "—")], ["路由", routePill(l.route)],
      ["渠道", l.channel ? `#${l.channel} ${ch?.name || ""}` : "—"], ["群組", l.group || "—"], ["IP", l.ip || "—"],
      ["請求 ID", h("span", { class: "row", style: { justifyContent: "flex-end" } }, mono(l.requestId || "—"), l.requestId ? btn("複製", () => copy(l.requestId), { sm: true }) : null)],
      l.upstreamRequestId && ["上游請求 ID", mono(l.upstreamRequestId)],
    ])),
    l.type === 2 ? card("用量與計費", kv([
      ["輸入 tokens", int(l.prompt)], ["快取命中", int(l.cache)], ["輸出 tokens", int(l.completion)],
      ["計費", `${dec(l.deep, 4)} Deep`], ["其中快取", `${dec(l.cacheDeep, 4)} Deep`],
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
  { t: "模型", f: (l) => (l.model ? [h("span", { class: "mono" }, l.publicModel || l.model), l.upstreamModel && l.upstreamModel !== l.publicModel ? sub(`→ ${l.upstreamModel}`) : null] : "—") },
  { t: "路由", hide: true, f: (l) => routePill(l.route) },
  { t: "渠道", hide: true, f: (l) => (l.channel ? channels.find((c) => c.id === l.channel)?.name || `#${l.channel}` : "—") },
  { t: "輸入 / 輸出", r: true, f: (l) => (l.type === 2 ? [`${int(l.prompt)} / ${int(l.completion)}`, l.cache ? sub(`快取 ${int(l.cache)}`) : null] : "—") },
  { t: "Deep", r: true, f: (l) => (l.deep ? dec(l.deep, 4) : "—") },
  { t: "耗時", r: true, f: (l) => (l.type === 2 ? h("span", { class: toneClass(latencyClass(l.seconds)) }, `${l.seconds}s`) : "—") },
  { t: "內容", hide: true, f: (l) => (l.content ? h("span", { class: "ellipsis", title: l.content }, l.content) : "—") },
];

export default async function (ctx) {
  const stats = h("div");
  const list = listView(ctx, {
    path: "/logs",
    defaults: { range: "24h", type: "", channel: "", model: "", user: "", q: "" },
    filters: (f, set, d) => [
      search(f.q, (v) => set({ q: v }, false), "搜尋客戶、金鑰、請求 ID 或內容"),
      select(RANGES, f.range, (v) => set({ range: v }), { "aria-label": "時間範圍" }),
      select([["", "全部類型"], ...Object.entries(LOG_TYPE).map(([k, [l]]) => [k, l])], f.type, (v) => set({ type: v }), { "aria-label": "類型" }),
      select([["", "全部模型"], ...(d?.models || []).map((m) => [m.name, m.label])], f.model, (v) => set({ model: v }), { "aria-label": "模型" }),
      select([["", "全部渠道"], ...(d?.channels || []).map((c) => [c.id, c.name])], f.channel, (v) => set({ channel: v }), { "aria-label": "渠道" }),
      f.user ? h("span", { class: "pill info" }, `客戶 ${d?.user?.username || `#${f.user}`}`) : null,
      h("span", { class: "grow" }),
      can("operator") ? download("匯出 CSV", () => `/logs/export${qs(f)}`) : null,
    ],
    onData: (d) => {
      const s = d.stats;
      mount(stats, h("div", { class: "grid g4" },
        kpi("請求", int(s.requests), s.rpm != null ? `平均每分鐘 ${dec(s.rpm, 2)} 次` : ""),
        kpi("錯誤", int(s.errors), s.requests + s.errors ? `錯誤率 ${((s.errors / (s.requests + s.errors)) * 100).toFixed(2)}%` : "", s.errors ? "neg" : ""),
        kpi("計費", `${dec(s.deep)} Deep`, `${compact(s.tokens)} tokens`),
        kpi("使用客戶", int(s.users))));
    },
    render: (d) => table(logCols(d.channels), d.items, { onRow: (l) => logDrawer(l, d.channels), emptyText: "沒有符合條件的日誌", dense: true }),
  });
  ctx.show(stats, list.el);
  await list.load();
}

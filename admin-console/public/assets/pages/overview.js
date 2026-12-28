import { LIVE_STATE, SOURCE, pctText } from "../quota-display.js";
import { api, card, delta, empty, h, int, kpi, kv, pct, pill, table, time, toneClass, until, usd } from "../ui.js";
import { orderDrawer } from "./orders.js";
import { channelPill, confPill, customerLink, gross, levelPill, meter, modelFinanceTable, orderPill, pctTone, railName, series, serviceList, statusHero, uptimeBars, uptimeText } from "./shared.js";

export default async function (ctx) {
  ctx.auto = 60000;
  const d = await api("/overview");
  const t = d.today, w = d.week;
  const worst = d.attention[0]?.level;
  const tone = worst === "critical" ? "bad" : worst === "warning" ? "warn" : "ok";
  const c = d.concurrency;
  ctx.show(
    card(d.attention.length ? `待處理事項（${d.attention.length}）` : "待處理事項",
      d.attention.length ? h("div", { class: "attn" }, d.attention.map((a) => h("a", { href: a.link }, levelPill(a.level), h("div", { class: "grow" }, h("div", { class: "t" }, a.title), a.detail ? h("div", { class: "d wrap-any" }, a.detail) : null), h("span", { class: "faint", "aria-hidden": "true" }, "›"))))
        : empty("目前沒有需要處理的事項"),
      { flush: true, cls: `sev-${tone}` }),
    h("div", { class: "grid g4" },
      kpi("今日收入", usd(t.revenueUsd), [delta(t.revenueUsd, t.previous?.revenueUsd), h("div", {}, `手續費 ${usd(t.feesUsd)}`)], "", { to: "#/finance?range=today", tip: "與昨日同一時段比較" }),
      kpi("今日成本", usd(t.costUsd), delta(t.costUsd, t.previous?.costUsd, true), "", { to: "#/finance?range=today", tip: "上游訂閱費按日攤提，加上錢包溢出費用" }),
      kpi("今日淨利", usd(t.profitUsd), delta(t.profitUsd, t.previous?.profitUsd), t.profitUsd < 0 ? "neg" : "pos", { to: "#/finance?range=today", tip: `收入 ${usd(t.revenueUsd)} − 手續費 ${usd(t.feesUsd)} − 成本 ${usd(t.costUsd)}` }),
      kpi("今日客戶請求", int(t.customer.requests), `快取命中 ${pct(t.customer.cacheHitRate)}`, "", { to: "#/logs?type=2&range=today&scope=customers" })),
    h("div", { class: "grid g-main" },
      card("服務狀態", [statusHero(d.status, h("div", { class: "row" }, h("div", {}, h("div", { class: "faint sm-t" }, "24 小時"), uptimeText(d.status.day.uptime)), h("div", {}, h("div", { class: "faint sm-t" }, "7 天"), uptimeText(d.status.week.uptime)))),
        h("div", { class: "card-b gap-m" }, uptimeBars(d.status.days), serviceList(d.services))], { flush: true, actions: h("a", { href: "#/network" }, "查看監控") }),
      card("客戶與容量", kv([
        ["客戶總數", int(d.customers.total)],
        ["今日新增", int(d.customers.newToday)],
        ["今日活躍", int(d.customers.activeToday)],
        ["客戶餘額", usd(d.customers.liabilityUsd)],
        ["其中付費餘額", usd(d.customers.paidLiabilityUsd)],
        ["啟用渠道", `${d.channels.active} / ${d.channels.total}`],
        c && ["目前並發", `${int(c.active)} / ${int(c.limit)}${c.waiting ? `（排隊 ${c.waiting}）` : ""}`],
        d.host && ["CPU / 記憶體", `${Math.round(d.host.cpu)}% / ${Math.round(d.host.memory)}%`],
        d.host && ["磁碟", `${Math.round(d.host.disk)}%`],
      ]))),
    h("div", { class: "grid g-main" },
      card("近 7 天收支", series(w.daily, "day", [{ k: "revenue", l: "收入", c: "var(--c1)" }, { k: "cost", l: "成本", c: "var(--c3)" }, { k: "profit", l: "淨利", c: "var(--c2)", type: "line" }], { label: "近 7 天收支" }),
        { sub: `收入 ${usd(w.revenueUsd)} · 手續費 ${usd(w.feesUsd)} · 成本 ${usd(w.costUsd)} · 淨利 ${usd(w.profitUsd)}`, actions: h("a", { href: "#/finance?range=7d" }, "查看明細") }),
      card("上游額度", d.accounts.length ? h("div", { class: "list" }, d.accounts.map((a) => h("div", { style: { display: "grid", gap: "6px" } },
        h("div", { class: "row between" }, h("a", { href: `#/upstream?account=${a.id}` }, a.label), h("b", { class: `num ${toneClass(pctTone(a.remainingPct))}` }, pctText(a.remainingPct))),
        meter(a.remainingPct),
        h("div", { class: "row sm-t faint" }, a.state !== "active" ? channelPill(a.state) : null, pill(...SOURCE[a.source === "live" ? "live" : "estimate"]), a.source === "live" ? null : confPill(a.confidence), ["stale", "error"].includes(a.liveState) ? pill(...LIVE_STATE[a.liveState]) : null, a.limiting === "short" ? pill("5 小時額度", "warn") : null, a.resetsAt ? `${until(a.resetsAt)}重置` : "重置時間未知")))) : empty("尚未建立上游帳號"),
        { flush: true, actions: h("a", { href: "#/upstream" }, "管理") })),
    card("各模型收支（近 7 天）", modelFinanceTable(w.publicModels, { onRow: (m) => { location.hash = `#/logs?model=${encodeURIComponent(m.model)}&range=7d&scope=customers&type=2`; } }), { flush: true, sub: "僅計客戶用量" }),
    card("最近付款", table([
      { t: "時間", f: (o) => time(o.at) },
      { t: "客戶", f: (o) => [customerLink(o.userId, o.username), o.internal ? [" ", pill("內部")] : null] },
      { t: "方案", f: (o) => o.label || `${o.deep} Deep` },
      { t: "付款方式", f: (o) => railName(o.rail) },
      { t: "金額", r: true, f: gross },
      { t: "狀態", f: (o) => orderPill(o.status) },
    ], d.recentOrders, { emptyText: "尚無付款紀錄", onRow: (o) => orderDrawer(o, { remote: d.refundsRemote, after: ctx.reload }) }), { flush: true, actions: h("a", { href: "#/orders" }, "全部訂單") }),
  );
}

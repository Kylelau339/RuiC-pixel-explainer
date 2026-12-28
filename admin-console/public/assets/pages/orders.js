import { RANGES, act, banner, btn, can, card, confirmRun, copy, dec, deep, dialog, download, formDialog, h, int, kpi, kv, listView, mount, pill, qs, search, select, table, time, toast, usd } from "../ui.js";
import { ORDER_STATUS, customerLink, gross, mono, orderPill, railName, refundPill, sub } from "./shared.js";

const STATUS_OPTS = [["payments", "付款訂單"], ["paid", "已付款"], ["pending", "待付款"], ["expired", "已過期"], ["refunds", "退款"], ["granted", "贈送與兌換"], ["all", "全部紀錄"]];

function refundForm(o, remote, after) {
  const isPass = o.kind === "pass";
  formDialog(`退款 · ${o.username}`, [
    { k: "amount", label: `退款金額（${o.currency}）`, type: "number", min: 0.01, max: o.gross, step: 0.01, value: o.gross, required: true, hint: `原訂單 ${gross(o)}` },
    { k: "providerRefundId", label: "付款商退款編號", placeholder: "選填" },
    { k: "note", label: "退款原因", type: "textarea", required: true, span: 2 },
    !isPass && { k: "debit", label: "按比例扣回 Deep", type: "checkbox", value: true, span: 2 },
    !isPass && o.related?.length && { k: "reverseBonus", label: `一併扣回相關贈送（${o.related.map((r) => r.label).join("、")}）`, type: "checkbox", value: true, span: 2 },
    isPass && { k: "revokePass", label: "同時撤銷通行證", type: "checkbox", value: true, span: 2 },
    o.rail === "stripe" && remote && { k: "viaStripe", label: "透過 Stripe 線上退款", type: "checkbox", value: true, span: 2 },
  ], async (v, idempotencyKey) => {
    const r = await act(`/orders/${encodeURIComponent(o.id)}/refund`, { body: { ...v, idempotencyKey } });
    if (r.refund?.status === "needs_review") toast("退款需要人工確認", "bad"); else toast("已記錄退款");
    after();
  }, {
    ok: "確認退款", danger: true,
    preview: (v) => (v.debit && v.amount ? `將扣回 ${dec((o.deep * v.amount) / o.gross)} Deep` : null),
    review: (v) => ({
      rows: [
        ["退款金額", gross(o), `${o.currency} ${v.amount.toFixed(2)}`],
        ...(isPass ? [["通行證", "保留", v.revokePass ? "撤銷" : "保留"]] : [["扣回 Deep", "—", v.debit ? deep((o.deep * v.amount) / o.gross) : "不扣回"]]),
        ...(isPass ? [] : (o.related || []).filter((r) => r.paid !== false && r.deep > 0).map((r) => [`${r.label}（${r.username || `#${r.userId}`}）`, "—", v.reverseBonus ? `扣回 ${deep(r.deep)}` : "不扣回"])),
      ],
      note: v.viaStripe ? "款項會透過 Stripe 退回客戶。" : "此操作只記錄退款。請另行在付款商後台退回款項。",
    }),
  });
}

export function orderDrawer(o, { remote, after } = {}) {
  const r = o.refund;
  const refresh = () => { dlg.close(); after?.(); };
  const path = `/orders/${encodeURIComponent(o.id)}/refund`;
  const editable = r && !o.intent && after;
  const dlg = dialog(o.label || "訂單", h("div", { class: "stack" },
    card("訂單資料", kv([
      ["狀態", orderPill(o.status)], ["客戶", customerLink(o.userId, o.username)], ["電郵", o.email || "—"], ["時間", `${time(o.at)} HKT`],
      ["類型", railName(o.kind)], ["管道", railName(o.rail)], ["Deep", deep(o.deep)], ["金額", gross(o)],
      o.grossUsd ? ["折合美元", usd(o.grossUsd)] : null, o.fee ? ["手續費", `${o.currency} ${dec(o.fee)}`] : null,
      ["訂單編號", h("span", { class: "row", style: { justifyContent: "flex-end" } }, mono(o.id), btn("複製", () => copy(o.id), { sm: true }))],
      o.reference && ["參考編號", mono(o.reference)], o.intentStatus && ["付款流程狀態", o.intentStatus], o.note && ["備註", o.note],
      o.relatedOrderId && ["關聯訂單", mono(o.relatedOrderId)],
    ])),
    o.related?.length ? card("相關贈送", table([{ t: "項目", f: (x) => x.label }, { t: "客戶", f: (x) => customerLink(x.userId) }, { t: "Deep", r: true, f: (x) => dec(x.deep) }], o.related, { dense: true }), { flush: true }) : null,
    r ? card("退款", kv([
      ["狀態", refundPill(r)], r.amount != null && ["金額", `${r.currency || o.currency} ${dec(r.amount)}`],
      ["扣回", r.debits?.length ? r.debits.map((x) => `${dec(x.deep)} Deep（${{ done: "已扣", pending: "待扣", failed: "失敗", unknown: "未確認", debiting: "處理中" }[x.state] || x.state}）`).join("、") : r.debited ? deep(r.debited) : "無"],
      ["時間", time(r.refundedAt || r.createdAt || r.at)], ["經手人", r.by || "—"], r.providerRefundId && ["退款編號", mono(r.providerRefundId)], r.note && ["說明", r.note], r.error && ["錯誤", r.error],
    ]), { actions: editable ? [
      r.status !== "refunded" && btn("標記已完成", () => formDialog("標記退款完成", [
        { k: "debitApplied", label: "Deep 已成功扣回", type: "checkbox", value: false, span: 2 },
        { k: "providerRefundId", label: "付款商退款編號", value: r.providerRefundId || "", span: 2 },
      ], async (v) => { await act(path, { method: "PUT", body: { action: "resolve", ...v } }); toast("已更新退款"); refresh(); }), { sm: true, role: "owner", live: true }),
      btn("修改備註", () => formDialog("修改退款備註", [{ k: "note", label: "說明", type: "textarea", value: r.note || "", span: 2 }, { k: "providerRefundId", label: "付款商退款編號", value: r.providerRefundId || "", span: 2 }],
        async (v) => { await act(path, { method: "PUT", body: { action: "note", ...v } }); toast("已更新"); refresh(); }), { sm: true, role: "owner", live: true }),
      r.status !== "needs_review" && btn("取消退款紀錄", () => confirmRun("取消退款紀錄", "只有未移動資金的退款紀錄可以取消。", () => act(path, { method: "PUT", body: { action: "cancel" } }), { danger: true, done: "已取消退款紀錄", after: refresh }), { sm: true, tone: "danger", role: "owner", live: true }),
    ] : null }) : null,
    o.refundable && after ? h("div", {}, btn("退款", () => refundForm(o, remote, refresh), { tone: "danger", role: "owner", live: true })) : null,
    o.intent && o.status === "expired" ? banner("info", "客戶建立了付款但沒有完成。") : null,
  ), { drawer: true });
}

export const orderCols = (withUser = true) => [
  { t: "時間", cls: "nowrap", sort: "at", f: (o) => time(o.at) },
  withUser && { t: "客戶", sort: "user", f: (o) => [customerLink(o.userId, o.username), o.internal ? h("div", {}, pill("內部")) : null] },
  { t: "項目", f: (o) => [o.label || `${o.deep} Deep`, sub(railName(o.rail))] },
  { t: "Deep", r: true, sort: "deep", f: (o) => dec(o.deep) },
  { t: "金額", r: true, sort: "usd", f: (o) => (o.gross ? [gross(o), sub(usd(o.grossUsd))] : "—") },
  { t: "狀態", f: (o) => orderPill(o.status) },
];

export default async function (ctx) {
  const head = h("div");
  const list = listView(ctx, {
    path: "/orders",
    sortKey: "at",
    defaults: { status: "payments", range: "all", rail: "", q: "", user: "" },
    filters: (f, set, d) => [
      search(f.q, (v) => set({ q: v }, false), "搜尋訂單、客戶或參考編號"),
      select(STATUS_OPTS.some(([k]) => k === f.status) ? STATUS_OPTS : [...STATUS_OPTS, [f.status, ORDER_STATUS[f.status]?.[0] || f.status]], f.status, (v) => set({ status: v }), { "aria-label": "狀態" }),
      select([["", "全部管道"], ...(d?.rails || []).map((r) => [r, railName(r)])], f.rail, (v) => set({ rail: v }), { "aria-label": "管道" }),
      select(RANGES, f.range, (v) => set({ range: v }), { "aria-label": "時間範圍" }),
      f.user ? pill(`客戶 #${f.user}`, "info") : null,
      h("span", { class: "grow" }),
      can("operator") ? download("匯出 CSV", () => `/orders/export${qs(f)}`) : null,
    ],
    onData: (d, f, set) => {
      const s = d.summary;
      const k = (label, v, hint, st) => kpi(label, v, hint, "", { onclick: () => set({ status: st }), active: f.status === st });
      mount(head, h("div", { class: "grid g4" },
        k("已付款", int(s.paid), `收入 ${usd(s.revenueUsd)}`, "paid"),
        k("待付款", int(s.pending), `已過期 ${int(s.expired)}`, "pending"),
        k("退款", int(s.refunds), "查看退款紀錄", "refunds"),
        k("贈送與兌換", int(s.granted), "不計入收入", "granted")));
    },
    render: (d, f, sort) => table(orderCols(), d.items, { sort, onRow: (o) => orderDrawer(o, { remote: d.refundsRemote, after: list.load }), emptyText: "沒有符合條件的訂單" }),
  });
  ctx.show(head, list.el);
  await list.load();
}

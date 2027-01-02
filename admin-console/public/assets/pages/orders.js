import { RANGES, act, banner, btn, can, card, confirmRun, copy, dec, deep, dialog, download, formDialog, h, int, kpi, kv, listView, mount, pill, qs, search, select, table, time, toast, usd } from "../ui.js";
import { ORDER_STATUS, customerLink, gross, mono, orderPill, railName, refundPill, sub } from "./shared.js";

const STATUS_OPTS = [["payments", "付款訂單"], ["settled", "已收款（不含內部）"], ["paid", "已付款"], ["pending", "待付款"], ["expired", "已過期"], ["refunds", "退款"], ["granted", "贈送與兌換"], ["all", "全部紀錄"]];

const INTENT = { INTENT: "已建立付款", CONSUME_INTENT: "已建立付款", READY: "等待付款", STRIPE_CHECKOUT: "已開啟 Stripe 結帳頁", STRIPE_PAID_WEBHOOK: "Stripe 已通知付款", PAID: "已付款", ALREADY_PAID: "已付款", VOID_RETURNED: "已作廢" };
const cash = (c, v) => `${c} ${Number(v).toFixed(2)}`;
const copyable = (v) => h("span", { class: "row", style: { justifyContent: "flex-end" } }, mono(v), btn("複製", () => copy(v), { sm: true }));

function refundForm(o, remote, after) {
  const isPass = o.kind === "pass";
  const bonuses = isPass ? [] : (o.related || []).filter((r) => r.paid !== false && r.deep > 0);
  const plan = (v) => {
    const principal = !isPass && v.debit && v.amount ? Math.round(((o.deep * v.amount) / o.gross) * 100) / 100 : 0;
    const people = new Map([[o.userId, { name: o.username || `#${o.userId}`, balance: o.balanceDeep ?? 0, need: principal }]]);
    if (v.reverseBonus) for (const r of bonuses) {
      const x = people.get(r.userId) || { name: r.username || `#${r.userId}`, balance: r.balanceDeep ?? 0, need: 0 };
      x.need += r.deep;
      people.set(r.userId, x);
    }
    return { principal, people: [...people.values()] };
  };
  const short = (x) => x.need > x.balance + 1e-6;
  formDialog(`退款 · ${o.username}`, [
    { k: "amount", label: `退款金額（${o.currency}）`, type: "number", min: 0.01, max: o.gross, step: 0.01, value: o.gross, required: true, hint: `原訂單 ${gross(o)}` },
    { k: "providerRefundId", label: "付款商退款編號", placeholder: "選填" },
    { k: "note", label: "退款原因", type: "textarea", required: true, span: 2 },
    !isPass && { k: "debit", label: "按比例扣回 Deep", type: "checkbox", value: true, span: 2 },
    bonuses.length && { k: "reverseBonus", label: `一併扣回相關贈送（${bonuses.map((r) => `${r.label} ${dec(r.deep)} Deep`).join("、")}）`, type: "checkbox", value: true, span: 2 },
    isPass && { k: "refundCard", label: "同時作廢此訂單的卡片（只限未使用的卡片）", type: "checkbox", value: true, span: 2 },
    o.rail === "stripe" && remote && { k: "viaStripe", label: "透過 Stripe 線上退款", type: "checkbox", value: true, span: 2 },
  ], async (v, idempotencyKey) => {
    const r = await act(`/orders/${encodeURIComponent(o.id)}/refund`, { body: { ...v, idempotencyKey } });
    if (r.refund?.status === "needs_review") toast("退款需要人工確認", "bad"); else toast("已記錄退款");
    if (r.cardRefund?.refunded) toast("此訂單的卡片已作廢");
    else if (r.cardRefund) toast(r.cardRefund.reason === "card_not_refundable" ? "退款已記錄，但卡片已啟用，不能作廢" : "退款已記錄，但卡片未能作廢，請到通行證頁面的卡包處理", "bad");
    after();
  }, {
    ok: "確認退款", danger: true,
    intro: o.rail === "stripe" && remote ? null : banner("warn", "此操作只記錄退款。請另行在付款商後台退回款項。"),
    preview: (v) => (isPass ? null : h("div", { class: "stack" }, plan(v).people.map((x) => h("div", { class: short(x) ? "neg" : "" },
      `${x.name}：目前餘額 ${deep(x.balance)}，合計扣回 ${deep(x.need)}，${short(x) ? "餘額不足" : `扣回後剩 ${deep(x.balance - x.need)}`}`)))),
    review: (v) => {
      const { principal, people } = plan(v);
      const lack = people.find(short);
      if (lack) throw new Error(`${lack.name} 的餘額只有 ${deep(lack.balance)}，不足以扣回 ${deep(lack.need)}。請調整退款金額或取消扣回。`);
      return {
        summary: [
          ["退款金額", `${cash(o.currency, v.amount)}（原訂單 ${gross(o)}）`],
          ["退款原因", v.note],
          v.providerRefundId && ["付款商退款編號", v.providerRefundId],
          ...(isPass ? [["卡片", v.refundCard ? "作廢此訂單未使用的卡片" : "保留"]] : [
            ["扣回本金", v.debit ? deep(principal) : "不扣回"],
            ...bonuses.map((r) => [`${r.label}（${r.username || `#${r.userId}`}）`, v.reverseBonus ? `扣回 ${deep(r.deep)}` : "不扣回"]),
            ...people.filter((x) => x.need > 0).map((x) => [`${x.name} 餘額`, `${deep(x.balance)} → ${deep(x.balance - x.need)}`]),
          ]),
        ],
        note: v.viaStripe ? "款項會透過 Stripe 退回客戶。" : "此操作只記錄退款。請另行在付款商後台退回款項。",
      };
    },
  });
}

export function orderDrawer(o, { remote, after } = {}) {
  const r = o.refund;
  const refresh = () => { dlg.close(); after?.(); };
  const path = `/orders/${encodeURIComponent(o.id)}/refund`;
  const editable = r && !o.intent && after;
  const cancellable = r && !r.debited && !(r.debits || []).some((x) => !["pending", "failed"].includes(x.state)) && !r.providerStatus && !["needs_review", "provider_pending"].includes(r.status);
  const dlg = dialog(o.label || "訂單", h("div", { class: "stack" },
    card("訂單資料", kv([
      ["狀態", orderPill(o.status)], ["客戶", customerLink(o.userId, o.username)], ["電郵", o.email || "—"], ["時間", `${time(o.at)} UTC+8`],
      ["類型", railName(o.kind)], ["管道", railName(o.rail)], ["Deep", deep(o.deep)], ["金額", gross(o)],
      o.grossUsd ? ["折合美元", usd(o.grossUsd)] : null, o.fee ? ["手續費", cash(o.currency, o.fee)] : null,
      ["訂單編號", copyable(o.id)],
      o.reference && ["參考編號", copyable(o.reference)], o.intentStatus && ["付款流程狀態", INTENT[o.intentStatus] || o.intentStatus], o.note && ["備註", o.note],
      o.relatedOrderId && ["關聯訂單", mono(o.relatedOrderId)],
    ])),
    o.related?.length ? card("相關贈送", table([{ t: "項目", f: (x) => x.label }, { t: "客戶", f: (x) => customerLink(x.userId, x.username) }, { t: "Deep", r: true, f: (x) => dec(x.deep) }, { t: "狀態", f: (x) => orderPill(x.reversed ? "reversed" : x.paid ? "granted" : "pending") }], o.related, { dense: true }), { flush: true }) : null,
    r ? card("退款", kv([
      ["狀態", refundPill(r)], r.amount != null && ["金額", cash(r.currency || o.currency, r.amount)],
      ["扣回", r.debits?.length ? r.debits.map((x) => `${dec(x.deep)} Deep（${{ done: "已扣", pending: "待扣", failed: "失敗", unknown: "未確認", debiting: "處理中", skipped: "未扣" }[x.state] || x.state}）`).join("、") : r.debited ? deep(r.debited) : "無"],
      ["時間", time(r.refundedAt || r.createdAt || r.at)], ["經手人", r.by || "—"], r.providerRefundId && ["退款編號", mono(r.providerRefundId)], r.note && ["說明", r.note], r.error && ["錯誤", r.error],
    ]), { actions: editable ? [
      r.status !== "refunded" && btn("標記已完成", () => formDialog("標記退款完成", [
        ...((r.debits || []).some((x) => ["debiting", "unknown"].includes(x.state)) ? [{ k: "debitApplied", label: "未確認的 Deep 扣回已成功", type: "checkbox", value: false, span: 2, hint: "尚未執行的扣回不會補扣" }] : []),
        { k: "providerRefundId", label: "付款商退款編號", value: r.providerRefundId || "", span: 2, disabled: r.providerStatus ? "由 Stripe 提供" : false },
      ], async (v) => { await act(path, { method: "PUT", body: { action: "resolve", ...v } }); toast("已更新退款"); refresh(); }), { sm: true, role: "owner", live: true }),
      btn("修改備註", () => formDialog("修改退款備註", [{ k: "note", label: "說明", type: "textarea", value: r.note || "", span: 2 }, { k: "providerRefundId", label: "付款商退款編號", value: r.providerRefundId || "", span: 2 }],
        async (v) => { await act(path, { method: "PUT", body: { action: "note", ...v } }); toast("已更新"); refresh(); }), { sm: true, role: "owner", live: true }),
      cancellable && btn("取消退款紀錄", () => confirmRun("取消退款紀錄", "只有未移動資金的退款紀錄可以取消。", () => act(path, { method: "PUT", body: { action: "cancel" } }), { danger: true, done: "已取消退款紀錄", after: refresh }), { sm: true, tone: "danger", role: "owner", live: true }),
    ] : null }) : null,
    o.refundable && after ? h("div", {}, btn("退款", () => refundForm(o, remote, refresh), { tone: "danger", role: "owner", live: true })) : null,
    o.intent && o.status === "expired" ? banner("info", "客戶建立了付款但沒有完成。") : null,
  ), { drawer: true });
}

export const orderCols = (withUser = true) => [
  { t: "時間", cls: "nowrap", sort: "at", local: (o) => o.at || "", f: (o) => time(o.at) },
  withUser && { t: "客戶", sort: "user", local: (o) => o.username || "", f: (o) => [customerLink(o.userId, o.username), o.internal ? h("div", {}, pill("內部")) : null] },
  { t: "項目", f: (o) => [o.label || `${o.deep} Deep`, sub(railName(o.rail))] },
  { t: "Deep", r: true, sort: "deep", local: (o) => o.deep, f: (o) => dec(o.deep) },
  { t: "金額", r: true, sort: "usd", local: (o) => o.grossUsd, f: (o) => (o.gross ? [gross(o), sub(usd(o.grossUsd))] : "—") },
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
      f.user ? pill(`客戶 ${d?.user?.username || `#${f.user}`}`, "info") : null,
      h("span", { class: "grow" }),
      can("operator") ? download("匯出 CSV", () => `/orders/export${qs(f)}`) : null,
    ],
    onData: (d, f, set) => {
      const s = d.summary;
      const k = (label, v, hint, st) => kpi(label, v, hint, "", { onclick: () => set({ status: st }), active: f.status === st });
      mount(head, h("div", { class: "grid g4" },
        k("已收款", int(s.paid), `淨收入 ${usd(s.revenueUsd)} · 不含內部帳號`, "settled"),
        k("待付款", int(s.pending), `已過期 ${int(s.expired)}`, "pending"),
        k("退款", int(s.refunds), "查看退款紀錄", "refunds"),
        k("贈送與兌換", int(s.granted), "不計入收入", "granted")));
    },
    render: (d, f, sort) => table(orderCols(), d.items, { sort, onRow: (o) => orderDrawer(o, { remote: d.refundsRemote, after: list.load }), emptyText: "沒有符合條件的訂單" }),
  });
  ctx.show(head, list.el);
  await list.load();
}

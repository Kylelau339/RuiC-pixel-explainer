import { act, api, btn, can, card, compact, dec, deep, delta, download, formDialog, h, int, kpi, kv, mount, pct, pill, qs, rangeLabel, search, signed, table, time, toast, usd } from "../ui.js";
import { logsHref } from "./logs.js?v=eco-log-01";
import { customerLink, modelFinanceTable, mono, otherFaces, railName, rangeTool, series, sub } from "./shared.js";

export default async function (ctx) {
  const range = rangeTool(ctx, "30d");
  const d = await api(`/finance?range=${range}`);
  const p = d.previous || {};
  const c = d.customer, i = d.internal, cash = d.cash, cap = d.capacity;
  const editSettings = async () => {
    const s = await api("/finance/settings");
    const picked = new Map(s.internalUsers.map((u) => [u.id, u.username]));
    const names = (m) => [...m].map(([id, n]) => `${n || "未知"} #${id}`).join("、") || "無";
    const before = names(picked);
    const list = h("div", { class: "chips" });
    const found = h("div", { class: "chips" });
    const draw = () => mount(list, picked.size ? [...picked].map(([id, n]) => h("button", { type: "button", class: "btn sm", title: "移除", onclick: () => { picked.delete(id); draw(); } }, `${n || "未知"} #${id} ✕`)) : h("span", { class: "faint" }, "尚未加入內部帳號"));
    draw();
    let seq = 0;
    const box = search("", async (q) => {
      const my = ++seq;
      if (!q.trim()) return mount(found);
      const r = await api(`/customers${qs({ q, limit: 8 })}`).catch(() => ({ items: [] }));
      if (my !== seq) return;
      const xs = r.items.filter((u) => !picked.has(u.id));
      mount(found, xs.length ? xs.map((u) => h("button", { type: "button", class: "btn sm", onclick: () => { picked.set(u.id, u.username); draw(); mount(found); box.value = ""; } }, `＋ ${u.username} #${u.id}`)) : h("span", { class: "faint" }, "沒有可加入的帳號"));
    }, "搜尋並加入帳號");
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });
    formDialog("財務設定", [
      { k: "cnyPerUsd", label: "人民幣匯率（CNY / USD）", type: "number", value: s.cnyPerUsd, min: 1, max: 20, required: true, span: 2 },
      { k: "confirmed", label: "已確認內部帳號清單", type: "checkbox", value: Boolean(s.confirmed), span: 2 },
    ], async (v) => { await act("/finance/settings", { method: "PUT", body: { ...v, internalUserIds: [...picked.keys()] } }); toast("已儲存財務設定"); ctx.reload(); }, {
      extra: () => h("div", { class: "field" }, h("span", {}, "內部帳號"), list, box, found, h("small", {}, `管理員帳號（${d.settings.admins.map((x) => `#${x}`).join("、") || "無"}）會自動視為內部帳號。`)),
      review: (v, rows) => ({ rows: names(picked) === before ? rows : [...rows, ["內部帳號", before, names(picked)]] }),
    });
  };
  const settingsBtn = btn("財務設定", editSettings, { sm: true, role: "owner" });
  const notes = [
    !d.settings.confirmed && "內部帳號清單尚未確認",
    d.unconfirmedAccounts && `${d.unconfirmedAccounts} 個上游帳號的月費尚未確認`,
  ].filter(Boolean);
  ctx.show(
    notes.length ? h("div", { class: "banner info" }, h("div", { class: "grow" }, `${notes.join("；")}。確認後數字會更準確。`), d.unconfirmedAccounts ? h("a", { href: "#/upstream" }, "前往上游") : null, settingsBtn) : null,
    h("div", { class: "grid g4" },
      kpi("收入", usd(d.revenueUsd), delta(d.revenueUsd, p.revenueUsd) || rangeLabel(range), "", { tip: "已付款訂單扣除退款後的金額" }),
      kpi("手續費", usd(d.feesUsd), delta(d.feesUsd, p.feesUsd, true)),
      kpi("訂閱分攤成本", usd(d.costUsd), delta(d.costUsd, p.costUsd, true), "", { tip: "訂閱月費按期間攤提，加上錢包溢出費用" }),
      kpi("淨利", usd(d.profitUsd), delta(d.profitUsd, p.profitUsd), d.profitUsd < 0 ? "neg" : "pos")),
    h("div", { class: "grid g-main" },
      card("收支走勢", series(d.daily, d.bucket, [{ k: "revenue", l: "收入", c: "var(--c1)" }, { k: "cost", l: "成本", c: "var(--c3)" }, { k: "profit", l: "淨利", c: "var(--c2)", type: "line" }], { label: "收支走勢" }),
        { sub: `${time(d.start)} 至 ${time(d.end)}（香港時間）`, actions: can("operator") ? download("匯出 CSV", `/finance/export?range=${range}`) : null }),
      card("現金摘要", kv([
        ["收入", usd(cash.revenueUsd)],
        ["已扣除退款", usd(cash.refundUsd)],
        ["手續費", usd(cash.feesUsd)],
        ["訂閱攤提", usd(cash.subscriptionUsd)],
        ["錢包溢出", usd(cash.walletUsd)],
        ["淨利", signed(cash.profitUsd)],
        [h("span", { class: "tip", title: "只計算在上游帳號中手動記錄的付款" }, "手動記錄的付款"), usd(cash.paidOutUsd)],
        ["目前每月訂閱", usd(cash.monthlyUsd)],
        ["客戶餘額", usd(d.liabilityUsd)],
        ["其中付費餘額", usd(d.paidLiabilityUsd)],
      ]), { actions: notes.length ? null : settingsBtn, sub: `1 USD = ${d.fx.cnyPerUsd} CNY / ${d.fx.hkdPerUsd} HKD` })),
    card("各公開模型收支", modelFinanceTable(d.publicModels, { full: true, onRow: (m) => { location.hash = logsHref({ model: m.model, range, scope: "customers", type: 2 }); } }), { flush: true, sub: "客戶用量。實收收入只計算由付費餘額支付的部分。" }),
    h("div", { class: "grid g3" },
      card("客戶用量", kv([
        ["請求", int(c.requests)], ["Tokens", compact(c.tokens)], ["快取命中率", pct(c.cacheHitRate)],
        ["官方牌價", usd(c.faceUsd)], ["DeepSeek 完整路由牌價", usd(c.flashFaceUsd)], ["DeepSeek Eco 路由牌價", usd(c.ecoFaceUsd)],
        ...otherFaces(d.publicModels, c.otherFaceUsd),
        ["上游點數", dec(c.credits)], ["計費金額", usd(c.sellUsd)], ["實收收入", usd(c.recognizedUsd)], ["用量成本", usd(c.costUsd)],
        ["毛利", signed(c.marginUsd)], ["付費用量毛利", signed(c.paidMarginUsd)],
      ])),
      card("內部帳號用量", kv([
        ["請求", int(i.requests)], ["Tokens", compact(i.tokens)], ["官方牌價", usd(i.faceUsd)], ["上游點數", dec(i.credits)],
        ["用量成本", usd(i.costUsd)], ["帳面計費", usd(i.sellUsd)], ["內部餘額", usd(i.balanceUsd)],
      ]), { sub: "不計入客戶收支" }),
      card("推廣成本與容量", kv([
        ["贈送額度消耗", usd(d.promo.freeCreditUsd)], ["快取免費", usd(d.promo.cacheFreeUsd)], ["零價請求", usd(d.promo.zeroPriceUsd)], ["試用", usd(d.promo.trialUsd)],
        ["推廣成本合計", usd(d.promo.totalUsd)], ["快取免費少收", usd(c.forgoneUsd)],
        ["已使用容量", usd(cap.allocatedUsd)], ["閒置容量", usd(cap.idleUsd)], ["實際每點成本", usd(cap.realizedUnitUsd, 3)],
      ]))),
    h("div", { class: "grid g2" },
      card("用量成本走勢", series(d.daily, d.bucket, [{ k: "recognized", l: "實收收入", c: "var(--c1)", type: "line" }, { k: "customerCost", l: "客戶成本", c: "var(--c3)", type: "line" }, { k: "internalCost", l: "內部成本", c: "var(--c2)", type: "line" }], { label: "用量成本走勢" })),
      card("快取命中率", series(d.daily, d.bucket, [{ k: "cacheHitRate", l: "快取命中率", c: "var(--c1)", type: "line" }], { fmt: (v) => pct(v), axis: (v) => pct(v, 0), domain: [0, 1], label: "快取命中率" }))),
    d.pass ? card("通行證", kv([["訂單", int(d.pass.orders)], ["收入", usd(d.pass.revenueUsd)], ["手續費", usd(d.pass.feesUsd)], ["請求", int(d.pass.requests)], ["用量成本", usd(d.pass.costUsd)], ["豁免計費", usd(d.pass.waivedUsd)]])) : null,
    h("div", { class: "grid g2" },
      card("付款管道", table([
        { t: "管道", f: (r) => [railName(r.rail), sub(`費率 ${pct(r.feeRate)}`)] },
        { t: "訂單", r: true, f: (r) => int(r.orders) },
        { t: "原幣金額", r: true, f: (r) => `${r.currency} ${dec(r.gross)}` },
        { t: "收入", r: true, f: (r) => usd(r.grossUsd) },
        { t: "手續費", r: true, f: (r) => usd(r.feeUsd) },
      ], d.rails), { flush: true }),
      card("方案銷售", table([
        { t: "方案", f: (r) => r.label || r.pack }, { t: "訂單", r: true, f: (r) => int(r.orders) }, { t: "Deep", r: true, f: (r) => dec(r.deep) }, { t: "收入", r: true, f: (r) => usd(r.usd) },
      ], d.packMix, { emptyText: "此期間沒有銷售" }), { flush: true })),
    card("上游模型用量成本", table([
      { t: "上游模型", f: (m) => [mono(m.model), m.known ? null : h("div", {}, pill("缺少倍率", "warn"))] },
      { t: "倍率", r: true, f: (m) => `${m.multiplier}×` },
      { t: "請求", r: true, sort: (m) => m.requests, f: (m) => int(m.requests) },
      { t: "官方牌價", r: true, sort: (m) => m.face, f: (m) => usd(m.face) },
      { t: "上游點數", r: true, sort: (m) => m.credits, f: (m) => dec(m.credits) },
      { t: "成本", r: true, sort: (m) => m.cost, f: (m) => usd(m.cost) },
    ], d.models), { flush: true, sub: cap.estimatedSplitShare > 0.01 ? `包含客戶與內部用量。${pct(cap.estimatedSplitShare, 0)} 的舊紀錄沒有上游模型，按當時路由比例估算。` : "包含客戶與內部用量" }),
    card("上游帳號用量成本", table([
      { t: "帳號", f: (r) => r.name },
      { t: "請求", r: true, sort: (r) => r.requests, f: (r) => int(r.requests) },
      { t: "上游點數", r: true, sort: (r) => r.credits, f: (r) => dec(r.credits) },
      { t: "每點成本", r: true, f: (r) => usd(r.unitUsd, 3) },
      { t: "成本", r: true, sort: (r) => r.cost, f: (r) => usd(r.cost) },
      { t: "其中內部", r: true, f: (r) => usd(r.internal) },
    ], d.channels), { flush: true }),
    h("div", { class: "grid g2" },
      card("贈送來源", table([
        { t: "來源", f: (g) => railName(g.source) }, { t: "次數", r: true, f: (g) => int(g.count) }, { t: "發放", r: true, f: (g) => deep(g.deep) }, { t: "消耗成本", r: true, f: (g) => usd(g.costUsd, 3) },
      ], d.grants, { emptyText: "此期間沒有贈送" }), { flush: true }),
      card("內部帳號明細", table([
        { t: "帳號", f: (u) => customerLink(u.id, u.username) }, { t: "請求", r: true, f: (u) => int(u.requests) }, { t: "上游點數", r: true, f: (u) => dec(u.credits) }, { t: "成本", r: true, f: (u) => usd(u.cost) },
      ], i.users, { emptyText: "此期間沒有內部用量" }), { flush: true })),
    d.payments.length ? card("上游付款紀錄", table([{ t: "帳號", f: (x) => x.account }, { t: "時間", f: (x) => time(x.at) }, { t: "類型", f: (x) => (x.kind === "wallet" ? "錢包" : "訂閱") }, { t: "金額", r: true, f: (x) => usd(x.usd) }, { t: "備註", f: (x) => x.note || "—" }], d.payments), { flush: true }) : null,
  );
}

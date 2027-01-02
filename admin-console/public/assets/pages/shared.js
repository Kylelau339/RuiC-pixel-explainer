import { RANGES, ago, api, bar, chart, dec, dot, h, hm, int, pct, pill, qs, search, seg, signed, table, time, toneClass, uptimeTone, usd } from "../ui.js";

export async function lookupCustomer(id) {
  const { customer: c } = await api(`/customers/${Number(id)}`);
  return { ...c, label: `${c.username}（#${c.id}${c.email ? ` · ${c.email}` : ""}）` };
}

/** Searchable customer picker that fills a numeric form field. */
export function customerPicker(k = "userId", fixed) {
  return (f) => {
    const out = h("div", { class: "chips" });
    const field = f.inputs[k];
    const choose = (c) => {
      f.set(k, c.id);
      field.input.dispatchEvent(new Event("input", { bubbles: true }));
      out.replaceChildren(pill(`${c.username}（#${c.id}）`, "info"));
    };
    if (fixed) {
      field.node.style.display = "none";
      api(`/customers/${fixed}`).then((d) => out.replaceChildren(pill(`${d.customer.username}（#${d.customer.id}）`, "info"))).catch(() => out.replaceChildren(pill(`#${fixed}`, "info")));
      return h("div", { class: "field" }, h("span", {}, "客戶"), out);
    }
    let n = 0;
    const box = search("", async (q) => {
      const my = ++n;
      if (!q.trim()) return out.replaceChildren();
      const d = await api(`/customers${qs({ q, limit: 8 })}`).catch(() => ({ items: [] }));
      if (my !== n) return;
      out.replaceChildren(...(d.items.length ? d.items.map((c) => h("button", { type: "button", class: "btn sm", onclick: () => choose(c) }, `${c.username} #${c.id}${c.email ? ` · ${c.email}` : ""}`)) : [h("span", { class: "faint" }, "找不到客戶")]));
    }, "以帳號或電郵搜尋客戶");
    box.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });
    return h("div", { class: "field" }, h("span", {}, "搜尋客戶"), box, out);
  };
}

export const ROLE = { owner: "擁有者", operator: "營運人員", viewer: "檢視者" };
export const LEVEL = { critical: ["嚴重", "bad"], warning: ["注意", "warn"], info: ["資訊", "info"], success: ["恢復", "ok"] };
export const levelPill = (l) => pill(...(LEVEL[l] || [l, ""]));

export const STATUS = { ok: ["運作正常", "ok"], degraded: ["部分降級", "warn"], down: ["服務中斷", "bad"], stale: ["探測逾時", "warn"], unknown: ["沒有探測資料", "none"] };

export function statusHero(st, extra) {
  const [label, tone] = STATUS[st.state] || STATUS.unknown;
  return h("div", { class: "status-hero" }, h("div", { class: `status-orb ${tone}`, "aria-hidden": "true" }),
    h("div", { class: "grow" }, h("div", { class: "status-title" }, label),
      h("div", { class: "muted sm-t" }, st.latest ? `${st.realCompletion ? "最近一次真實請求探測" : "最近一次探測"}：${ago(st.latest.at)}（${time(st.latest.at)} UTC+8）· ${int(st.latest.ms)} ms` : "尚未收到探測結果")),
    extra);
}

export function uptimeBars(days) {
  if (!days?.length) return null;
  return h("div", {},
    h("div", { class: "uptime", role: "img", "aria-label": `過去 ${days.length} 天每日可用率` }, days.map((d) => {
      const t = d.samples ? uptimeTone(d.uptime) : "none";
      return h("i", { class: t === "ok" ? "" : t || "none", title: d.samples ? `${d.day}：可用率 ${pct(d.uptime, 2)} · ${d.samples} 次探測 · 降級 ${d.degraded || 0} · 中斷 ${d.down || 0} · 平均 ${int(d.avgMs)} ms` : `${d.day}：沒有探測資料` });
    })),
    h("div", { class: "faint row between", style: { fontSize: "11px", marginTop: "6px" } }, h("span", {}, days[0].day), h("span", {}, "每日可用率（香港時間）"), h("span", {}, days[days.length - 1].day)));
}

export const uptimeText = (v) => h("span", { class: `num ${toneClass(uptimeTone(v))}` }, pct(v, 2));

export function serviceList(services) {
  return h("div", { class: "svc" }, services.map((s) => h("div", {}, h("div", { class: "row" }, dot(s.ok ? "ok" : "bad"), h("b", {}, s.label)), h("small", {}, s.ok ? `正常 · ${int(s.ms)} ms` : s.error || `HTTP ${s.status}`))));
}

export const RAIL = { unfunded: "無入帳來源", rebate: "回饋", opcpay: "OPCPay", stripe: "Stripe", redeem: "兌換碼", first_topup_bonus: "首充獎勵", first_topup: "首充獎勵", promo: "優惠碼", invite: "邀請獎勵", welcome: "迎新贈送", signup_invite: "註冊邀請", manual: "手動調整", paid: "付費充值", debit: "扣減", pass: "通行證", bonus: "贈送", invitee_first_topup: "受邀首充獎勵", inviter_reward: "邀請人獎勵", invitee_reward: "受邀人獎勵", ladder: "階梯獎勵", payment: "付款", unknown: "未知來源" };
export const railName = (r) => RAIL[r] || r || "—";

export const ORDER_STATUS = { paid: ["已付款", "ok"], pending: ["待付款", "warn"], expired: ["已過期", ""], void: ["已作廢", ""], refunded: ["已退款", "bad"], partially_refunded: ["部分退款", "warn"], refund_requested: ["退款申請中", "warn"], refund_review: ["退款待確認", "bad"], granted: ["已發放", "info"], reversed: ["已扣回", "warn"] };
export const orderPill = (s) => pill(...(ORDER_STATUS[s] || [s, ""]));

export const REFUND = { requested: ["申請中", "warn"], processing: ["處理中", "info"], provider_pending: ["付款商處理中", "info"], debiting: ["扣回中", "info"], needs_review: ["待人工確認", "bad"], refunded: ["已退款", "bad"], cancelled: ["已取消", ""], rejected: ["已拒絕", ""] };
export const refundPill = (r) => (r ? pill(...(REFUND[r.status] || [r.status, ""])) : h("span", { class: "faint" }, "—"));

export const gross = (o) => (o.gross ? `${o.currency || ""} ${Number(o.gross).toFixed(2)}` : "—");

export const LOG_TYPE = { 1: ["充值", "ok"], 2: ["消耗", ""], 3: ["管理", "info"], 4: ["系統", ""], 5: ["錯誤", "bad"], 6: ["退款", "warn"] };
export const logPill = (t) => pill(...(LOG_TYPE[t] || [String(t), ""]));

export const CHANNEL = { active: ["啟用中", "ok"], disabled: ["已停用", ""], auto_disabled: ["自動停用", "bad"], none: ["未綁定渠道", ""] };
export const channelPill = (s) => pill(...(CHANNEL[s] || [s, ""]));

export const ROUTE = { flash: "完整路由", eco: "Eco 路由", unknown: "Eco 未知", model: "獨立模型" };
export const routePill = (r) => (r ? pill(ROUTE[r] || r, r === "eco" ? "accent" : r === "unknown" ? "warn" : r === "model" ? "info" : "") : h("span", { class: "faint" }, "—"));

export const MODEL_STATUS = { draft: ["草稿", ""], testing: ["測試通過", "info"], publishing: ["上線中", "warn"], published: ["已上線", "ok"], external: ["已上線", "ok"], pending: ["尚未部署", ""], retired: ["已下線", ""], deleted: ["已刪除", ""] };
export const modelPill = (s) => pill(...(MODEL_STATUS[s] || [s, ""]));

export const CONF = { high: ["信心高", "ok"], medium: ["信心中", "info"], low: ["信心低", "warn"] };
export const confPill = (c) => pill(...(CONF[c] || [c || "—", ""]), "額度估算的可信度。記錄一次上游快照可提高可信度。");

export const TOKEN_STATUS = { active: ["啟用中", "ok"], disabled: ["已停用", ""], expired: ["已過期", "warn"], exhausted: ["額度用盡", "bad"] };
export const tokenPill = (s) => pill(...(TOKEN_STATUS[s] || [s, ""]));

export const customerLink = (id, name) => (id ? h("a", { href: `#/customers${qs({ id })}` }, name || `#${id}`) : h("span", { class: "faint" }, "—"));
export const sub = (t) => (t ? h("span", { class: "sub" }, t) : null);
export const mono = (t) => h("span", { class: "mono wrap-any" }, t ?? "—");

export const pctTone = (p) => (p == null ? "" : p <= 10 ? "bad" : p <= 20 ? "warn" : "ok");
export const meter = (p) => bar([[(p || 0) / 100, { bad: "var(--c4)", warn: "var(--c3)", ok: "var(--c1)" }[pctTone(p)] || "var(--ink-3)"]]);

/** Range selector bound to the URL. */
export function rangeTool(ctx, def, opts = RANGES) {
  const value = opts.some(([k]) => k === ctx.params.range) ? ctx.params.range : def;
  ctx.tools(seg(opts, value, (v) => { ctx.setParams({ range: v === def ? "" : v }); ctx.reload(); }, "時間範圍"));
  return value;
}

export const bucketX = (bucket) => (r) => (bucket === "hour" ? hm(r.at) : r.day.slice(5));
export const withLabels = (rows, bucket) => rows.map((r) => ({ ...r, label: bucket === "hour" ? time(r.at) : r.day }));
export const series = (rows, bucket, defs, o) => chart(withLabels(rows, bucket), defs, { x: bucketX(bucket), ...o });

export const price = (v) => (v == null ? "—" : `$${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 })}`);
const credits = (v) => (v == null ? "—" : `${dec(v, 5)} 點`);
const marginCell = (sell, cost) => {
  if (!sell || cost == null) return h("span", {}, "—");
  const m = (sell - cost) / sell;
  return h("span", { class: m < 0 ? "neg" : "pos" }, pct(m, 0));
};
/** rows: [label, prices, { unit: "credits" | "margin", cost, free }] */
export function priceGrid(rows) {
  return h("div", { class: "price3" }, h("span", { class: "hd" }, "每 1M tokens"), h("span", { class: "hd" }, "輸入"), h("span", { class: "hd" }, "快取"), h("span", { class: "hd" }, "輸出"),
    rows.filter(Boolean).map(([l, p, o = {}]) => [h("span", { class: "muted" }, l), ...["input", "cache", "output"].map((k) => {
      if (o.unit === "margin") return k === "cache" && o.free ? h("span", { class: "faint" }, "免費中") : marginCell(p?.[k], o.cost?.[k]);
      if (k === "cache" && o.free) return h("span", { title: `原價 ${price(p?.cache)}` }, "免費");
      return h("span", {}, o.unit === "credits" ? credits(p?.[k]) : price(p?.[k]));
    })]));
}

/** Sell prices beside the cash cost of upstream credits and the resulting margin. */
export function costGrid(sell, cost, { free, extra = [] } = {}) {
  const same = sell.peak.input === sell.offPeak.input && sell.peak.cache === sell.offPeak.cache && sell.peak.output === sell.offPeak.output;
  const windows = same ? [["全天", sell.peak]] : [["尖峰", sell.peak], ["離峰", sell.offPeak]];
  return priceGrid([
    ...windows.map(([l, p]) => [`${l}售價`, p, { free }]),
    cost?.cashUsd && ["現金成本", cost.cashUsd],
    ...extra,
    ...(cost?.cashUsd ? windows.map(([l, p]) => [`${l}毛利率`, p, { unit: "margin", cost: cost.cashUsd, free }]) : []),
  ]);
}

export const otherFaces = (models, total) => {
  const rows = (models || []).filter((m) => m.model !== "deepseek-v4.1-flash" && m.faceUsd > 0).map((m) => [`${m.label} 牌價`, usd(m.faceUsd, 3)]);
  return rows.length ? rows : total ? [["其他模型牌價", usd(total, 3)]] : [];
};

export function modelFinanceTable(rows, { full, onRow } = {}) {
  return table([
    { t: "模型", f: (m) => [h("b", {}, m.label), sub(m.model), m.status && !["published", "external"].includes(m.status) ? modelPill(m.status) : null] },
    { t: "請求", r: true, f: (m) => int(m.requests) },
    { t: "計費金額", r: true, f: (m) => usd(m.sellUsd, 3) },
    { t: "實收收入", r: true, f: (m) => usd(m.recognizedUsd, 3) },
    { t: "用量成本", r: true, f: (m) => usd(m.costUsd, 3) },
    { t: "毛利", r: true, f: (m) => [signed(m.marginUsd, 3), m.marginPct != null ? sub(pct(m.marginPct)) : null] },
    full && { t: "快取免費讓利", r: true, hide: true, f: (m) => usd(m.forgoneUsd || 0, 3) },
    full && { t: "上游點數", r: true, hide: true, f: (m) => dec(m.credits, 2) },
    full && { t: "內部用量成本", r: true, hide: true, f: (m) => usd(m.internalCostUsd, 3) },
    full && { t: "實際上游模型", hide: true, f: (m) => (m.upstreams.length ? h("div", { class: "chips" }, m.upstreams.map((u) => pill(u))) : "—") },
  ], rows, { emptyText: "此期間沒有用量", onRow: onRow });
}

export function jsonField(v, label) {
  if (!v || !String(v).trim()) return {};
  try { const o = JSON.parse(v); if (!o || typeof o !== "object" || Array.isArray(o)) throw 0; return o; } catch { throw new Error(`${label}需要是 JSON 物件`); }
}
export const pretty = (v) => (v && (typeof v !== "object" || Object.keys(v).length) ? (typeof v === "string" ? v : JSON.stringify(v, null, 2)) : "");

/** Editable rows of inputs. cols: [{k, l, type, ph}] */
export function rowEditor(cols, rows, { add = "新增一列", blank = {} } = {}) {
  const box = h("div", { class: "inline-edit" });
  box.style.setProperty("--n", cols.length - 1);
  const body = h("div", { class: "inline-edit" });
  const items = [];
  const mk = (r) => {
    const inputs = cols.map((c) => h("input", { type: c.type || "text", step: c.type === "number" ? "any" : null, value: r[c.k] ?? "", placeholder: c.ph || c.l, "aria-label": c.l }));
    const item = { inputs };
    const row = h("div", { class: "ie-row" }, inputs, h("button", { type: "button", class: "btn sm ghost danger", "aria-label": "移除此列", onclick: () => { items.splice(items.indexOf(item), 1); row.remove(); } }, "移除"));
    items.push(item);
    body.append(row);
  };
  rows.forEach(mk);
  box.append(h("div", { class: "ie-row ie-h" }, cols.map((c) => h("span", {}, c.l)), h("span")), body, h("div", {}, h("button", { type: "button", class: "btn sm", onclick: () => mk(blank) }, add)));
  return { el: box, value: () => items.map((it) => Object.fromEntries(cols.map((c, i) => [c.k, c.type === "number" ? (it.inputs[i].value === "" ? null : Number(it.inputs[i].value)) : it.inputs[i].value.trim()]))).filter((r) => r[cols[0].k] !== "" && r[cols[0].k] != null) };
}

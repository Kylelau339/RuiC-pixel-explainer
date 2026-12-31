import { act, ago, api, banner, btn, can, card, chart, compact, confirmBox, confirmRun, copy, dec, deep, dialog, errorBox, formDialog, h, int, kpi, kv, listView, mini, mount, pct, pill, search, seg, select, signed, skeleton, tabView, table, tabs, time, toLocalInput, toast, usd } from "../ui.js";
import { compactLogCols, logDrawer, logsHref } from "./logs.js?v=eco-log-01";
import { orderCols, orderDrawer } from "./orders.js";
import { customerLink, modelFinanceTable, otherFaces, railName, sub } from "./shared.js";
import { tokenCols, tokenDrawer, tokenForm } from "./tokens.js";

const tierPill = (t, on = true) => (on && !t.eligible ? pill(`${t.name}（不適用）`, "", "管理員帳號或自訂群組不套用會員等級") : on && !t.applied ? pill(`${t.name}（待同步）`, "warn", "等級尚未套用到客戶群組") : on ? pill(t.name + (t.source === "manual" ? " · 手動" : ""), t.rank > 0 ? "accent" : "") : pill(`${t.name}（未生效）`, "", "會員等級尚未啟用，不影響計費"));
const statusPill = (u) => (u.status === "active" ? pill("正常", "ok") : pill("已停用", "bad"));
const FILTERS = [["all", "全部客戶"], ["members", "會員"], ["paying", "付費客戶"], ["active", "7 天活躍"], ["disabled", "已停用"], ["negative", "負餘額"], ["internal", "內部帳號"]];
const PASS = { active: ["有效", "ok"], queued: ["排隊中", "info"], paused: ["已暫停", "warn"], revoked: ["已撤銷", "bad"], expired: ["已過期", ""] };

export async function openCustomer(id, { after, onClose } = {}) {
  const dlg = dialog("客戶資料", skeleton(2), { drawer: true });
  dlg.el.addEventListener("close", () => onClose?.());
  let tab = "info";
  let logType = "";
  let dirty = false;
  const refresh = async () => { dirty = true; await load(); };
  dlg.el.addEventListener("close", () => { if (dirty) after?.(); });
  async function load() {
    let d;
    try { d = await api(`/customers/${id}`); } catch (e) { mount(dlg.body, errorBox(e, load)); return; }
    const u = d.customer, us = d.usage;
    dlg.el.querySelector("h3").textContent = u.username;
    const admin = u.role >= 10;
    const base = `/customers/${u.id}`;
    const balance = () => formDialog(`調整餘額 · ${u.username}`, [
      { k: "dir", label: "操作", type: "select", value: "add", options: [["add", "增加"], ["sub", "扣減"]] },
      { k: "deep", label: "Deep", type: "number", min: 0.01, max: 100000, required: true },
      { k: "note", label: "原因", type: "textarea", required: true, span: 2 },
    ], async (v, idempotencyKey) => {
      await act(`${base}/balance`, { body: { deep: v.dir === "sub" ? -v.deep : v.deep, note: v.note, idempotencyKey } });
      toast("已調整餘額"); refresh();
    }, { ok: "確認調整", preview: (v) => (v.deep ? `調整後餘額：${deep(u.balanceDeep + (v.dir === "sub" ? -v.deep : v.deep))}` : null),
      review: (v) => ({ rows: [["餘額", deep(u.balanceDeep), deep(u.balanceDeep + (v.dir === "sub" ? -v.deep : v.deep))], ["原因", "—", v.note]], danger: v.dir === "sub" }) });
    const setBalance = () => formDialog(`設定餘額 · ${u.username}`, [
      { k: "deep", label: "新餘額（Deep）", type: "number", min: 0, max: 100000, value: "", required: true, span: 2, hint: `目前餘額：${deep(u.balanceDeep)}` },
      { k: "note", label: "原因", type: "textarea", required: true, span: 2 },
    ], async (v, idempotencyKey) => { await act(`${base}/balance-set`, { body: { ...v, idempotencyKey } }); toast("已設定餘額"); refresh(); },
    { ok: "覆寫餘額", danger: true, review: (v) => ({ rows: [["餘額", deep(u.balanceDeep), deep(v.deep)]], note: "餘額會直接覆寫為新數值。" }) });
    const edit = () => formDialog(`編輯 ${u.username}`, [
      { k: "displayName", label: "顯示名稱", value: u.displayName },
      { k: "group", label: "計費群組", type: "select", value: u.group, options: d.groups.map((g) => [g.name, `${g.name}${g.ratio != null ? ` ×${g.ratio}` : ""}${g.served ? "" : "（無可用渠道）"}`]), disabled: can("owner") ? false : "修改計費群組需要擁有者權限" },
      { k: "remark", label: "備註", type: "textarea", value: u.remark, span: 2 },
    ], async (v) => { await act(base, { method: "PUT", body: v }); toast("已儲存"); refresh(); }, { review: true });
    const tier = () => formDialog(`指派會員等級 · ${u.username}`, [
      { k: "tierId", label: "等級", type: "select", span: 2, value: u.tier.source === "manual" ? u.tier.tierId : "", options: [["", "依門檻自動判定"], ...d.tiers.map((t) => [t.id, t.name])] },
      { k: "expiresAt", label: "到期時間", type: "datetime-local", value: toLocalInput(u.tier.expiresAt), when: (v) => v.tierId, hint: "留空表示永久" },
      { k: "note", label: "備註", value: u.tier.note, when: (v) => v.tierId },
    ], async (v) => { await act(`${base}/tier`, { method: "PUT", body: v }); toast("已更新等級"); refresh(); },
    { ok: "指派等級", intro: d.membershipEnabled ? null : banner("info", "會員等級尚未啟用，指派結果暫不影響計費。"),
      review: d.membershipEnabled ? (v) => {
        const t = d.tiers.find((x) => x.id === v.tierId);
        return { rows: [["會員等級", u.tier.name, t ? t.name : "依門檻自動判定"], ...(t ? [["計費群組", u.group, t.group || "default"], ["折扣", `${d.tiers.find((x) => x.id === u.tier.tierId)?.discountPct || 0}%`, `${t.discountPct}%`], ["到期時間", u.tier.expiresAt ? time(u.tier.expiresAt) : "—", v.expiresAt ? time(v.expiresAt) : "永久"]] : [])], note: "會員等級已啟用，此客戶的計費群組會立即更新。" };
      } : false });
    const tokenMeta = async () => { const t = await api(`/tokens?user=${u.id}&limit=50`); return t; };

    const body = h("div", { class: "stack" });
    const bar = h("div", { class: "drawer-tabs" });
    const views = {
      info: () => [
        mini([["累計消耗", deep(u.usedDeep)], ["累計付款", usd(u.paidUsd)], ["7 天用量", deep(u.weekDeep)]]),
        card("帳號", kv([
          ["ID", `#${u.id}`], ["顯示名稱", u.displayName || "—"], ["狀態", statusPill(u)], ["群組", u.group],
          ["會員等級", h("span", {}, tierPill(u.tier, d.membershipEnabled), u.tier.expiresAt ? ` 至 ${time(u.tier.expiresAt)}` : "")],
          ["兩步驗證", d.twoFactor ? "已啟用" : "未啟用"], ["註冊", time(u.createdAt)], ["最近登入", time(u.lastLoginAt)], ["最近活躍", time(u.lastActiveAt)],
          ["邀請人", d.inviter ? customerLink(d.inviter.id, d.inviter.username) : "—"],
          d.invitees.length ? ["邀請的客戶", h("span", { class: "chips", style: { justifyContent: "flex-end" } }, d.invitees.map((x) => customerLink(x.id, x.username)))] : null,
          u.remark && ["備註", u.remark],
        ])),
        d.passes.length ? card("通行證", table([{ t: "方案", f: (p) => p.name }, { t: "狀態", f: (p) => pill(...PASS[p.status]) }, { t: "到期", f: (p) => time(p.until) }], d.passes, { dense: true }), { flush: true }) : null,
        admin ? banner("info", "這是管理員帳號，不能在此停用或刪除。") : card("帳號管理", h("div", { class: "row" },
          btn(u.status === "active" ? "停用帳號" : "啟用帳號", () => confirmRun(u.status === "active" ? "停用帳號" : "啟用帳號", u.status === "active" ? `停用 ${u.username}？客戶會被登出且無法使用服務。` : `恢復 ${u.username} 的帳號？`, () => act(`${base}/status`, { body: { enabled: u.status !== "active" } }), { danger: u.status === "active", done: "已更新帳號狀態", after: refresh }), { role: "operator", live: true }),
          u.email && btn("寄送重設密碼信", () => confirmRun("寄送重設密碼信", `寄送重設密碼信到 ${u.email}？`, () => act(`${base}/reset-password`), { done: "已寄出" }), { role: "owner", live: true }),
          d.twoFactor && btn("重設兩步驗證", () => confirmRun("重設兩步驗證", `移除 ${u.username} 的兩步驗證？`, () => act(`${base}/reset-2fa`), { danger: true, done: "已重設", after: refresh }), { role: "owner", live: true }),
          btn("設定餘額", setBalance, { role: "owner", live: true }),
          btn("刪除帳號", () => confirmRun("刪除帳號", `刪除 ${u.username}？此操作無法在營運台復原。`, () => act(base, { method: "DELETE" }), { danger: true, done: "已刪除帳號", after: () => { dirty = true; dlg.close(); } }), { tone: "danger", role: "owner", live: true }))),
      ],
      usage: () => [
        mini([["30 天請求", int(us.requests)], ["Tokens", compact(us.tokens)], ["快取命中", pct(us.cacheHitRate)], ["毛利", signed(us.marginUsd, 3)]]),
        card("每日用量", chart(us.daily, [{ k: "deep", l: "Deep", c: "var(--c1)" }], { fmt: (v) => `${dec(v)} Deep`, axis: (v) => dec(v), label: "每日用量" })),
        card("收支", kv([["計費金額", usd(us.sellUsd, 3)], ["實收收入", usd(us.recognizedUsd, 3)], ["用量成本", usd(us.costUsd, 3)], ["上游點數", dec(us.credits)], ["DeepSeek 完整路由牌價", usd(us.flashFaceUsd, 3)], ["DeepSeek Eco 路由牌價", usd(us.ecoFaceUsd, 3)], ...otherFaces(us.models, us.otherFaceUsd)])),
        card("各模型", modelFinanceTable(us.models, { onRow: (m) => { location.hash = logsHref({ user: u.id, model: m.model, range: "30d" }); } }), { flush: true }),
      ],
      orders: () => [
        card("訂單", table(orderCols(false), d.orders, { onRow: (o) => orderDrawer(o, { remote: d.refundsRemote, after: refresh }), emptyText: "尚無訂單", dense: true }), { flush: true, actions: h("a", { href: `#/orders?user=${u.id}&status=all` }, "全部") }),
        card("入帳紀錄", table([{ t: "時間", f: (c) => time(c.at) }, { t: "來源", f: (c) => railName(c.source) }, { t: "Deep", r: true, f: (c) => dec(c.deep) }, { t: "說明", f: (c) => h("span", { class: "ellipsis", title: c.note || c.key }, c.note || c.key || "—") }], d.credits, { emptyText: "尚無入帳紀錄", dense: true }), { flush: true }),
      ],
      tokens: async () => {
        const t = await tokenMeta();
        const meta = { groups: t.groups, models: t.models, after: refresh };
        return card("API 金鑰", table(tokenCols(false), t.items, { onRow: (x) => tokenDrawer(x, meta), emptyText: "尚無金鑰", dense: true }), { flush: true, actions: admin ? null : btn("新增金鑰", () => tokenForm(null, { ...meta, userId: u.id }), { sm: true, role: "owner", live: true }) });
      },
      logs: async () => {
        const rows = logType ? (await api(`/logs?user=${u.id}&range=30d&type=${logType}&limit=20`)).items : d.logs;
        return card("最近日誌", [h("div", { class: "filters" }, seg([["", "全部"], ["2", "成功請求"], ["5", `錯誤（30 天 ${int(d.errorCount)}）`]], logType, (v) => { logType = v; show(); }, "日誌類型")),
          table(compactLogCols, rows, { onRow: (l) => logDrawer(l), emptyText: "沒有符合條件的日誌", dense: true })],
        { flush: true, actions: h("a", { href: logsHref({ user: u.id, range: logType ? "30d" : "7d", type: logType }) }, "在日誌頁開啟") });
      },
    };
    const show = async () => {
      mount(bar, tabs([["info", "資料"], ["usage", "用量"], ["orders", `訂單（${d.orders.length}）`], ["tokens", `金鑰（${d.tokens.length}）`], ["logs", d.errorCount ? `日誌（${int(d.errorCount)} 錯誤）` : "日誌"]], tab, (t) => { tab = t; show(); }));
      const my = `${tab}|${logType}`;
      try { const v = await views[tab](); if (my === `${tab}|${logType}`) mount(body, v); } catch (e) { mount(body, errorBox(e, show)); }
    };
    mount(dlg.body, h("div", { class: "stack" },
      h("div", { class: "row" }, statusPill(u), tierPill(u.tier, d.membershipEnabled), u.internal ? pill("內部帳號", "info") : null, h("b", { class: `num ${u.balanceDeep < 0 ? "neg" : ""}` }, `餘額 ${deep(u.balanceDeep)}`), h("span", { class: "grow" }),
        btn("調整餘額", balance, { tone: "primary", sm: true, role: admin ? "owner" : "operator", live: true }),
        btn("編輯", edit, { sm: true, role: admin ? "owner" : "operator", live: true }),
        btn("會員等級", tier, { sm: true, role: "owner" })),
      u.email ? h("div", { class: "row sm-t" }, h("span", { class: "muted wrap-any" }, u.email), btn("複製電郵", () => copy(u.email), { sm: true, tone: "ghost" }), h("a", { class: "btn sm ghost", href: `mailto:${u.email}` }, "寄信")) : null,
      d.passHold ? banner("warn", "此客戶有進行中的通行證額度暫扣。") : null,
      bar, body));
    await show();
  }
  await load();
}

async function membershipView(ctx) {
  const m = await api("/membership");
  const form = (t = {}) => {
    const fields = [{ k: "name", label: "等級名稱", value: t.name, required: true }];
    if (!t.base) fields.push(
      { k: "rank", label: "排序", type: "number", min: 1, step: 1, value: t.rank ?? Math.max(0, ...m.tiers.map((x) => x.rank)) + 1, hint: "數字越大等級越高" },
      { k: "group", label: "計費群組", value: t.group, placeholder: "留空自動產生" },
      { k: "discountPct", label: "折扣（%）", type: "number", min: 0, max: 90, value: t.discountPct ?? 0, hint: "相對標準售價" },
      { k: "minPaidDeep", label: "累計付款門檻（Deep）", type: "number", min: 0, value: t.minPaidDeep ?? 0 },
      { k: "minUsedDeep", label: "累計消耗門檻（Deep）", type: "number", min: 0, value: t.minUsedDeep ?? 0 },
      { k: "match", label: "門檻條件", type: "select", value: t.match || "any", options: [["any", "符合其中一項"], ["all", "兩項皆符合"]], hint: "兩項門檻皆為 0 時只能手動指派" },
      { k: "rpmTotal", label: "總請求上限", type: "number", min: 0, step: 1, value: t.rpmTotal ?? "", placeholder: "沿用預設" },
      { k: "rpmSuccess", label: "成功請求上限", type: "number", min: 1, step: 1, value: t.rpmSuccess ?? "", placeholder: "沿用預設" },
    );
    fields.push({ k: "perks", label: "權益說明", type: "textarea", value: t.perks, span: 2 });
    formDialog(t.id ? "編輯等級" : "新增等級", fields, async (v) => {
      await act(t.id ? `/membership/tiers/${t.id}` : "/membership/tiers", { method: t.id ? "PUT" : "POST", body: v });
      toast("等級已儲存"); ctx.reload();
    }, { wide: !t.base, review: !m.enabled ? false : t.id ? true : (v) => ({
      summary: [["等級名稱", v.name], ["排序", v.rank], ["計費群組", v.group || "自動產生"], ["折扣", `${v.discountPct || 0}%`], ["累計付款門檻", `${dec(v.minPaidDeep || 0)} Deep`], ["累計消耗門檻", `${dec(v.minUsedDeep || 0)} Deep`], ["門檻條件", v.match === "all" ? "兩項皆符合" : "符合其中一項"], ["請求上限", `${v.rpmTotal ?? "預設"} / ${v.rpmSuccess ?? "預設"}`]],
      note: "會員等級已啟用。符合門檻的客戶會立即移至此等級的計費群組。",
    }) });
  };
  const toggle = async () => {
    const on = !m.enabled;
    if (!(await confirmBox(on ? "啟用會員等級" : "停用會員等級", on ? `啟用後，${m.pending} 位客戶會移至對應等級的計費群組，並需要重新登入。` : "停用後，由等級制度調整過的客戶會回到原本的群組。", { ok: on ? "啟用" : "停用", danger: !on }))) return;
    const r = await act("/membership/enabled", { body: { enabled: on } });
    toast(`已更新 ${r.moved} 位客戶${r.errors.length ? `，${r.errors.length} 位失敗` : ""}`, r.errors.length ? "bad" : "ok");
    ctx.reload();
  };
  const rule = (t) => {
    if (t.base) return "所有客戶";
    const parts = [t.minPaidDeep ? `付款 ≥ ${dec(t.minPaidDeep)} Deep` : null, t.minUsedDeep ? `消耗 ≥ ${dec(t.minUsedDeep)} Deep` : null].filter(Boolean);
    return parts.length ? parts.join(t.match === "all" ? " 且 " : " 或 ") : "僅限手動指派";
  };
  return [
    banner(m.enabled ? "ok" : "info", m.enabled ? `會員等級已啟用。系統每分鐘同步等級與折扣。${m.lastSync ? `上次同步 ${ago(m.lastSync.at)}。` : ""}` : "會員等級尚未啟用。目前只顯示各客戶符合的等級，不會改變客戶的計費群組。"),
    m.lastSync?.errors?.length ? banner("bad", `同步失敗：${m.lastSync.errors.map((e) => `#${e.userId} ${e.error}`).join("；")}`) : null,
    card("會員等級", table([
      { t: "等級", f: (t) => [h("b", {}, t.name), h("span", { class: "sub mono" }, t.group)] },
      { t: "門檻", f: (t) => [rule(t), sub(t.perks)] },
      { t: "折扣", r: true, f: (t) => [`${dec(t.discountPct)}%`, sub(`×${t.targetRatio}`)] },
      { t: "限流", r: true, f: (t) => (t.rpmSuccess != null ? `${t.rpmTotal} / ${t.rpmSuccess}` : "預設") },
      { t: "客戶", r: true, f: (t) => [h("a", { href: `#/customers?tier=${t.id}` }, int(t.members)), m.enabled ? sub(`已套用 ${int(t.appliedMembers)}`) : null] },
      { t: "", act: true, f: (t) => [btn("編輯", () => form(t), { sm: true, role: "owner" }), t.base ? null : btn("刪除", () => confirmRun("刪除等級", `刪除 ${t.name}？`, () => act(`/membership/tiers/${t.id}`, { method: "DELETE" }), { danger: true, done: "已刪除", after: ctx.reload }), { sm: true, tone: "danger", role: "owner" })] },
    ], m.tiers), {
      flush: true,
      sub: `折扣跟隨標準售價（目前 ×${m.baseRatio}）。${m.excluded ? `${m.excluded} 位管理員、停用或其他群組的客戶不參與自動分級。` : ""}`,
      actions: [
        m.enabled ? btn("立即同步", async () => { const r = await act("/membership/sync"); toast(`已同步，更新 ${r.moved} 位客戶`); ctx.reload(); }, { sm: true, role: "owner", live: true }) : null,
        btn(m.enabled ? "停用" : "啟用", toggle, { sm: true, tone: m.enabled ? "danger" : "", role: "owner", live: true }),
        btn("新增等級", () => form(), { sm: true, tone: "primary", role: "owner" }),
      ],
    }),
  ];
}

export default async function (ctx) {
  const openId = ctx.params.id;
  await tabView(ctx, [["list", "客戶"], ["tiers", "會員等級"]], async (t) => {
    if (t === "tiers") return membershipView(ctx);
    const head = h("div");
    const open = (id) => { ctx.setParams({ id }); openCustomer(id, { after: list.load, onClose: () => ctx.setParams({ id: "" }) }); };
    const list = listView(ctx, {
      path: "/customers",
      sortKey: "new",
      defaults: { q: "", filter: "all", tier: "", group: "" },
      filters: (f, set, d) => [
        search(f.q, (v) => set({ q: v }, false), "搜尋帳號、電郵、ID"),
        select(FILTERS, f.filter, (v) => set({ filter: v }), { "aria-label": "篩選" }),
        select([["", "全部等級"], ...(d?.tiers || []).map((x) => [x.id, x.name])], f.tier, (v) => set({ tier: v }), { "aria-label": "等級" }),
        select([["", "全部群組"], ...(d?.groups || []).map((g) => [g.name, `${g.name}（${g.users}）`])], f.group, (v) => set({ group: v }), { "aria-label": "群組" }),
        h("span", { class: "grow" }),
        btn("新增客戶", () => formDialog("新增客戶", [
          { k: "username", label: "帳號", required: true, hint: "2 到 20 個英數字元" },
          { k: "displayName", label: "顯示名稱" },
          { k: "password", label: "初始密碼", type: "password", required: true, span: 2, hint: "至少 8 個字元" },
        ], async (v) => { const r = await act("/customers", { body: v }); toast("已建立客戶"); await list.load(); if (r.id) setTimeout(() => open(r.id)); }, { ok: "建立" }), { tone: "primary", role: "owner", live: true }),
      ],
      onData: (d, f, set) => {
        const s = d.summary;
        const k = (l, v, hint, fl) => kpi(l, v, hint, "", { onclick: () => set({ filter: fl }), active: f.filter === fl });
        mount(head, h("div", { class: "grid g4" },
          k("客戶", int(s.total), `餘額合計 ${deep(s.balanceDeep)}`, "all"),
          k("付費客戶", int(s.paying), `會員 ${int(s.members)}`, "paying"),
          k("7 天活躍", int(s.active), `已停用 ${int(s.disabled)}`, "active"),
          k("內部帳號", int(s.internal), "不計入客戶統計", "internal")));
      },
      render: (d, f, sort) => table([
        { t: "客戶", sort: "name", f: (u) => [u.username, sub(`#${u.id} · ${u.email || "無電郵"}`)] },
        { t: d.membershipEnabled ? "等級 / 群組" : "群組 / 等級（未啟用）", f: (u) => h("div", { class: "chips" }, d.membershipEnabled ? [tierPill(u.tier), pill(u.group)] : [pill(u.group), u.tier.rank > 0 || u.tier.source === "manual" ? tierPill(u.tier, false) : null], u.internal ? pill("內部", "info") : null) },
        { t: "狀態", f: statusPill },
        { t: "餘額（Deep）", r: true, sort: "balance", f: (u) => h("span", { class: u.balanceDeep < 0 ? "neg" : "" }, dec(u.balanceDeep)) },
        { t: "累計消耗（Deep）", r: true, sort: "usage", hide: true, f: (u) => dec(u.usedDeep) },
        { t: "7 天用量（Deep）", r: true, sort: "week", f: (u) => [dec(u.weekDeep), sub(`${int(u.weekRequests)} 次`)] },
        { t: "累計付款", r: true, sort: "paid", f: (u) => (u.paidOrders ? usd(u.paidUsd) : "—") },
        { t: "最近活躍", sort: "last", f: (u) => (u.lastActiveAt ? ago(u.lastActiveAt) : "—") },
      ], d.items, { sort, onRow: (u) => open(u.id), emptyText: "沒有符合條件的客戶" }),
    });
    await list.load();
    if (openId && !ctx.soft && !ctx.opened) { ctx.opened = true; setTimeout(() => open(openId)); }
    return [head, list.el];
  });
}

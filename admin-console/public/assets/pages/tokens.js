import { act, ago, api, banner, btn, can, card, changed, confirmBox, confirmRun, copy, dec, deep, dialog, formDialog, h, kv, listView, pill, search, select, table, time, toLocalInput, toast } from "../ui.js";
import { customerLink, customerPicker, lookupCustomer, mono, sub, tokenPill } from "./shared.js";

export const MODE = { auto: "自動：先用通行證", pass_only: "只用通行證", payg_only: "只用 Deep", pass: "通行證", wallet: "錢包", payg: "錢包" };

function showKey(title, key) {
  dialog(title, h("div", { class: "stack" }, banner("warn", "完整金鑰只會顯示這一次，請立即複製。"), h("div", { class: "secret mono" }, key), h("div", {}, btn("複製金鑰", () => copy(key), { tone: "primary" }))));
}

export function tokenForm(t, { userId, groups = [], models = [], after }) {
  const base = t ? { name: t.name, deep: t.unlimited ? null : Math.round(t.remainDeep * 100) / 100, group: t.group, models: t.models, allowIps: t.allowIps, expiresAt: t.expiresAt ? new Date(Math.floor(Date.parse(t.expiresAt) / 60000) * 60000).toISOString() : null } : {};
  const groupOpts = (list) => [["", "跟隨客戶群組"], ...[...new Set([...list, ...(t?.group ? [t.group] : [])])].map((g) => [g, g])];
  const loadGroups = async (id, f) => {
    const r = id ? await api(`/token-groups?user=${id}`).catch(() => ({ groups: [] })) : { groups: [] };
    if (f.values().userId !== id) return;
    const cur = f.values().group;
    f.setOptions("group", groupOpts(r.groups), r.groups.includes(cur) ? cur : "");
  };
  formDialog(t ? `編輯金鑰 · ${t.name}` : "新增金鑰", [
    !t && { k: "userId", label: "客戶 ID", type: "number", min: 1, step: 1, value: userId || "", required: true, span: 2, onChange: loadGroups },
    { k: "name", label: "名稱", value: t?.name || "", required: true },
    { k: "deep", label: "額度上限（Deep）", type: "number", min: 0, value: base.deep ?? "", placeholder: "不限" },
    { k: "expiresAt", label: "到期時間", type: "datetime-local", value: toLocalInput(t?.expiresAt), hint: "留空表示永久有效" },
    { k: "group", label: "計費群組", type: "select", value: t?.group || "", options: groupOpts(t ? t.groups || groups : userId ? groups : []), disabled: !can("owner") && "只有擁有者可以修改計費群組", hint: "只列出此客戶可用的群組" },
    { k: "models", label: "可用模型", type: "multi", span: 2, value: t?.models || [], options: [...new Set([...models, ...(t?.models || [])])].map((m) => [m, m]), hint: "全部不選表示不限制" },
    { k: "allowIps", label: "允許的 IP", type: "textarea", span: 2, value: t?.allowIps || "", placeholder: "每行一個 IP 或網段，留空表示不限制" },
  ], async (v) => {
    if (t) {
      const body = changed(v, base);
      if (Object.keys(body).length) await act(`/tokens/${t.id}`, { method: "PUT", body });
      toast("已儲存金鑰");
    } else {
      const r = await act("/tokens", { body: v });
      setTimeout(() => showKey("金鑰已建立", r.key));
    }
    after?.();
  }, t ? { review: true } : { ok: "建立金鑰", extra: customerPicker("userId", userId), review: async (v) => {
    const c = await lookupCustomer(v.userId);
    return {
      summary: [["客戶", c.label], ["名稱", v.name], ["額度上限", v.deep == null ? "不限" : deep(v.deep)], ["到期時間", v.expiresAt ? time(v.expiresAt) : "永久有效"], ["計費群組", v.group || `跟隨客戶群組（${c.group}）`], ["可用模型", v.models.length ? v.models.join("、") : "不限制"], ["允許的 IP", v.allowIps || "不限制"]],
      note: `新金鑰會立即生效，用量從 ${c.username} 的帳戶扣除。`,
    };
  } });
}

export function tokenDrawer(t, opts) {
  const close = () => { dlg.close(); opts.after?.(); };
  const ok = t.manageable && !t.protected;
  const dlg = dialog(t.name || `金鑰 #${t.id}`, h("div", { class: "stack" },
    t.protected ? banner("info", "此金鑰供系統服務使用，不能在營運台修改。") : !t.manageable ? banner("info", "管理員帳號的金鑰不能在此修改。") : null,
    t.denied ? banner("bad", "此金鑰已被路由閘道封鎖。") : null,
    card("金鑰資料", kv([
      ["客戶", customerLink(t.userId, t.username)], ["金鑰", mono(t.hint)], ["狀態", tokenPill(t.status)],
      ["額度", t.unlimited ? "不限" : deep(t.remainDeep)], ["已使用", deep(t.usedDeep)], ["群組", t.group || "跟隨客戶"],
      ["可用模型", t.models.length ? t.models.join("、") : "不限"], ["允許 IP", t.allowIps ? t.allowIps.replace(/\n/g, "、") : "不限"],
      ["建立", time(t.createdAt)], ["最近使用", time(t.accessedAt)], ["到期", t.expiresAt ? time(t.expiresAt) : "永久"],
      t.billingMode && ["計費模式", MODE[t.billingMode] || t.billingMode],
    ])),
    ok ? h("div", { class: "row" },
      btn("編輯", () => tokenForm(t, { ...opts, after: close }), { tone: "primary", role: "operator", live: true }),
      btn(t.status === "active" ? "停用" : "啟用", () => confirmRun(t.status === "active" ? "停用金鑰" : "啟用金鑰", `${t.status === "active" ? "停用" : "啟用"}「${t.name}」？`, () => act(`/tokens/${t.id}/status`, { body: { enabled: t.status !== "active" } }), { danger: t.status === "active", done: "已更新金鑰狀態", after: close }), { role: "operator", live: true }),
      t.denied != null && btn(t.denied ? "解除封鎖" : "閘道封鎖", () => confirmRun(t.denied ? "解除封鎖" : "封鎖金鑰", t.denied ? "恢復此金鑰通過路由閘道？" : "閘道封鎖只是輔助措施。要確實停用金鑰，請優先使用「停用」。", () => act(`/tokens/${t.id}/deny`, { body: { denied: !t.denied } }), { danger: !t.denied, done: "已更新封鎖狀態", after: close }), { role: "operator", live: true }),
      btn("輪替金鑰", async () => {
        if (!(await confirmBox("輪替金鑰", "產生新的金鑰值，舊金鑰會立即失效。", { ok: "輪替", danger: true }))) return;
        const r = await act(`/tokens/${t.id}/rotate`);
        close(); showKey("新金鑰", r.key);
      }, { role: "owner", live: true }),
      btn("刪除", () => confirmRun("刪除金鑰", `永久刪除「${t.name}」？`, () => act(`/tokens/${t.id}`, { method: "DELETE" }), { danger: true, done: "已刪除金鑰", after: close }), { tone: "danger", role: "owner", live: true })) : null,
  ), { drawer: true });
}

export const tokenCols = (withUser) => [
  { t: "金鑰", f: (t) => [t.name || `#${t.id}`, sub(t.hint)] },
  withUser && { t: "客戶", f: (t) => customerLink(t.userId, t.username) },
  { t: "狀態", f: (t) => h("div", { class: "chips" }, tokenPill(t.status), t.denied ? pill("已封鎖", "bad") : null, t.protected ? pill("系統", "info") : null) },
  { t: "剩餘額度（Deep）", r: true, f: (t) => (t.unlimited ? "不限" : dec(t.remainDeep)) },
  { t: "已使用（Deep）", r: true, f: (t) => dec(t.usedDeep) },
  { t: "限制", hide: true, f: (t) => [t.group, t.models.length ? `${t.models.length} 個模型` : "", t.allowIps ? "IP 限制" : "", t.expiresAt ? `到期 ${time(t.expiresAt).slice(0, 10)}` : ""].filter(Boolean).join(" · ") || "—" },
  { t: "最近使用", f: (t) => (t.accessedAt ? ago(t.accessedAt) : "從未") },
];

export default async function (ctx) {
  let meta = { groups: [], models: [] };
  const list = listView(ctx, {
    path: "/tokens",
    defaults: { q: "", user: "", mine: "" },
    filters: (f, set) => [
      search(f.q, (v) => set({ q: v }, false), "搜尋金鑰名稱或客戶"),
      select([["", "全部金鑰"], ["1", "服務帳號金鑰"]], f.mine, (v) => set({ mine: v }), { "aria-label": "範圍" }),
      f.user ? pill(`客戶 #${f.user}`, "info") : null,
      h("span", { class: "grow" }),
      btn("新增金鑰", () => tokenForm(null, { ...meta, userId: f.user, after: list.load }), { tone: "primary", role: "owner", live: true }),
    ],
    onData: (d) => { meta = { groups: d.groups, models: d.models }; },
    render: (d) => table(tokenCols(true), d.items, { onRow: (t) => tokenDrawer(t, { ...meta, after: list.load }), emptyText: "沒有符合條件的金鑰" }),
  });
  ctx.show(list.el);
  await list.load();
}

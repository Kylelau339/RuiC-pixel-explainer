import { act, ago, api, banner, btn, can, card, confirmBox, empty, formDialog, h, int, kv, localList, pill, seg, tabView, table, time, toast, toggle } from "../ui.js";
import { levelPill, sub } from "./shared.js";

const DELIVERY = { sent: ["已寄出", "ok"], inbox: ["站內", ""], held_readonly: ["唯讀模式未寄出", "warn"], no_mail_key: ["未設定寄信金鑰", "warn"] };
const delivery = (x) => DELIVERY[x] || ["寄送失敗", "bad"];
const RULES = [["email", "以電郵發送告警"], ["low", "上游剩餘額度過低"], ["stale", "上游額度估算信心偏低或即時讀數失效（僅站內）"], ["od_credential", "OpenDesign 登入憑證失效"], ["channel_down", "渠道不可用"], ["service_down", "服務無法連線"], ["probe", "探測失敗或降級"], ["errors", "服務端錯誤率過高"], ["latency", "延遲過高"], ["concurrency", "並發接近上限"], ["host", "主機資源不足"], ["heal", "自癒事件"], ["payments", "付款與退款異常"], ["holidays", "缺少假日設定"], ["campaigns", "活動異常"]];
const AUD = { all: "全部客戶", group: "指定群組", user: "單一客戶" };

export default async function (ctx) {
  const d = await api("/notifications");
  const refresh = () => { ctx.badge(); ctx.reload(); };
  ctx.tools(
    btn("全部標為已讀", async () => { await act("/notifications/read"); refresh(); }, { disabled: !d.unread }),
    btn("立即檢查", async () => { const r = await act("/notifications/scan"); toast(r.created ? `新增 ${r.created} 則通知` : "沒有新的告警"); refresh(); }, { role: "operator" }),
    btn("發送測試", async () => {
      if (!(await confirmBox("發送測試", `會寄一封測試電郵到 ${d.target.to}。`, { ok: "發送" }))) return;
      const r = await act("/notifications/test");
      toast(`測試通知：${delivery(r.delivery)[0]}`); refresh();
    }, { role: "operator" }));

  const mailNote = !d.target.mailConfigured ? banner("warn", "尚未設定寄信金鑰，告警只會顯示在站內。") : !d.target.live ? banner("warn", "唯讀模式下記錄告警，但不會寄出電郵。") : null;

  function inbox() {
    const mode = ["unread", "critical"].includes(ctx.params.show) ? ctx.params.show : "all";
    const items = d.items.filter((n) => (mode === "unread" ? !n.read : mode === "critical" ? n.level === "critical" : true));
    return [mailNote, card("通知紀錄", localList(items, (rows) => (rows.length ? h("div", { class: "list" }, rows.map((n) => h("div", {},
      levelPill(n.level),
      h("div", { class: "grow" },
        h("div", { style: { fontWeight: n.read ? 400 : 650 } }, n.link ? h("a", { href: n.link, onclick: () => { if (!n.read) act("/notifications/read", { body: { id: n.id } }).then(ctx.badge).catch(() => {}); } }, n.title) : n.title),
        n.body && n.body !== n.title ? h("div", { class: "muted sm-t wrap-any" }, n.body) : null,
        h("div", { class: "faint sm-t", title: time(n.at) }, ago(n.at))),
      h("div", { class: "row" }, n.delivery !== "inbox" ? pill(...delivery(n.delivery), n.delivery) : null, n.read ? null : btn("標為已讀", async () => { await act("/notifications/read", { body: { id: n.id } }); refresh(); }, { sm: true, tone: "ghost" }))))) : empty(mode === "unread" ? "沒有未讀通知" : "沒有通知")),
    { match: (n) => `${n.title} ${n.body}`, placeholder: "搜尋通知", filters: seg([["all", "全部"], ["unread", `未讀 ${d.unread}`], ["critical", "嚴重"]], mode, (v) => { ctx.setParams({ show: v === "all" ? "" : v }); ctx.reload(); }, "篩選通知") }), { flush: true, sub: `${d.unread} 則未讀` })];
  }

  function rules() {
    const r = d.rules;
    return [mailNote, h("div", { class: "grid g2" },
      card("告警項目", h("div", { class: "gap-m" }, RULES.map(([k, l]) => h("div", { class: "row between" }, h("span", {}, l), toggle(r[k], async (v, el) => {
        el.disabled = true;
        try { await act("/notifications/rules", { method: "PUT", body: { [k]: v } }); r[k] = v; toast(`${l}已${v ? "開啟" : "關閉"}`); } catch (e) { el.checked = !v; toast(e.message, "bad"); } finally { el.disabled = false; }
      }, { disabled: !can("owner"), label: l })))), { sub: can("owner") ? "切換後立即生效" : "只有擁有者可以修改告警規則" }),
      card("門檻與收件人", kv([
        ["收件人", d.target.to], ["檢查頻率", "每 5 分鐘"], ["重複告警間隔", `${r.cooldownHours} 小時`],
        ["錯誤率門檻", `${Math.round(r.errorRate * 100)}%`], ["延遲門檻", `${r.latencySeconds} 秒`],
      ]), { actions: btn("編輯", () => formDialog("告警門檻", [
        { k: "cooldownHours", label: "重複告警間隔（小時）", type: "number", min: 1, max: 168, value: r.cooldownHours, required: true, span: 2 },
        { k: "errorRate", label: "錯誤率門檻（%）", type: "number", min: 1, max: 100, value: Math.round(r.errorRate * 100), required: true },
        { k: "latencySeconds", label: "延遲門檻（秒）", type: "number", min: 10, max: 600, value: r.latencySeconds, required: true },
      ], async (v) => { await act("/notifications/rules", { method: "PUT", body: { ...v, errorRate: v.errorRate / 100 } }); toast("門檻已儲存"); ctx.reload(); }), { sm: true, role: "owner" }) }))];
  }

  const compose = () => formDialog("寄信給客戶", [
    { k: "audience", label: "收件對象", type: "select", value: "user", options: [["user", AUD.user], ["group", AUD.group], ["all", AUD.all]] },
    { k: "userId", label: "客戶 ID", type: "number", min: 1, step: 1, required: true, when: (v) => v.audience === "user" },
    { k: "group", label: "群組", type: "select", value: d.groups[0], options: d.groups.map((g) => [g, g]), when: (v) => v.audience === "group" },
    { k: "subject", label: "主旨", required: true, span: 2 },
    { k: "text", label: "內容", type: "textarea", rows: 8, required: true, span: 2 },
  ], async (v, idempotencyKey) => { const r = await act("/broadcasts", { body: { ...v, idempotencyKey } }); toast(`開始寄送給 ${r.total} 位客戶`); ctx.reload(); }, {
    wide: true, ok: "寄出", danger: true,
    review: async (v) => {
      const p = await act("/broadcasts/preview", { body: v });
      if (!p.total) throw new Error("沒有符合條件且有電子郵件的客戶");
      return { rows: [["收件對象", "—", AUD[v.audience]], ["收件人數", "—", `${p.total} 位`], ["主旨", "—", v.subject]], note: `將寄給 ${p.total} 位客戶，例如 ${p.sample.join("、")}。寄出後無法撤回。`, extra: h("pre", { class: "logbox" }, v.text) };
    },
  });
  const mail = () => [mailNote, card("客戶郵件", table([
    { t: "主旨", f: (b) => [b.subject, sub(`${b.by} · ${time(b.at)}`)] }, { t: "對象", f: (b) => AUD[b.audience] || b.audience },
    { t: "已寄出", r: true, f: (b) => `${int(b.sent)} / ${int(b.total)}` }, { t: "失敗", r: true, f: (b) => int(b.failed) },
    { t: "狀態", f: (b) => (b.interrupted ? pill("已中斷", "bad", "寄送在完成前中斷，部分收件人未收到") : b.done ? pill("完成", b.failed ? "warn" : "ok") : pill("寄送中", "info")) },
  ], d.broadcasts, { emptyText: "尚未寄送過客戶郵件" }), { flush: true, sub: "只寄給啟用中且有電子郵件的客戶，不含內部帳號", actions: btn("撰寫郵件", compose, { sm: true, tone: "primary", role: "owner", live: true }) })];

  await tabView(ctx, [["inbox", "通知"], ["rules", "規則"], ["mail", "客戶郵件"]], (t) => ({ inbox, rules, mail })[t]());
}

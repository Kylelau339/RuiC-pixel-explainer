import { qrSvg } from "../qr.js";
import { act, ago, api, banner, btn, can, card, confirmRun, copy, deep, dialog, diffList, download, formDialog, h, kv, listView, pill, search, state, tabView, table, time, timeSec, toast } from "../ui.js";
import { ROLE, customerLink, mono, sub } from "./shared.js";

const roleOpts = Object.entries(ROLE);
const AREA = { account: "上游帳號", auth: "登入", broadcast: "客戶郵件", campaign: "活動", channel: "渠道", customer: "客戶", finance: "財務", group: "群組", holidays: "假日", invite_program: "邀請計劃", logs: "日誌", membership: "會員", model: "模型", network: "網絡", notify: "通知", operator: "營運帳號", order: "訂單", orders: "訂單", passes: "通行證", pool: "帳號池", pricing: "售價", promo: "優惠碼", redemption: "兌換碼", routing: "路由閘道", signup_invite: "註冊邀請碼", site: "網站", system: "系統", token: "API 金鑰" };
const VERB = { create: "新增", update: "修改", delete: "刪除", payment: "記錄付款", payment_delete: "刪除付款", quota_reset: "重設額度", od_connect: "連接 OpenDesign 額度", od_disconnect: "中斷 OpenDesign 額度", od_refresh: "重新讀取 OpenDesign 額度", od_login: "開始 OpenDesign 登入", od_login_cancel: "取消 OpenDesign 登入", od_login_failed: "OpenDesign 登入失敗", od_rejected: "OpenDesign 憑證被拒", screenshot: "讀取截圖", snapshot: "記錄快照", login: "登入", logout: "登出", password: "更改密碼", revoke_others: "登出其他裝置", totp: "驗證", totp_enable: "啟用兩步驗證", totp_disable: "停用兩步驗證", send: "寄出", auto_end: "自動結束", auto_start: "自動開始", end: "結束", start: "開始", schedule: "排程", batch: "批次操作", copy: "複製", fix: "修復", order: "調整順序", status: "變更狀態", test: "測試", balance: "調整餘額", balance_set: "設定餘額", reset_password: "寄送重設密碼信", reset: "重設", reset_2fa: "重設兩步驗證", tier: "指派等級", settings: "修改設定", attach: "開放渠道", ratio: "調整倍率", export: "匯出", assign: "指派等級", enabled: "切換開關", sync: "同步", tier_create: "新增等級", tier_delete: "刪除等級", tier_update: "修改等級", publish: "上線", unpublish: "下線", free_card_billing: "執行免費卡計費", policy: "修改策略", probe: "探測", rules: "修改規則", scan: "檢查", refund: "退款", refund_update: "更新退款", engine: "修改設定", grant: "發放", pause: "暫停", extend: "延長", revoke: "撤銷", "reset-card": "記錄重置卡", reset_card: "記錄重置卡", save: "儲存", deny: "封鎖", rotate: "更換", unassign: "取消指派" };
const actionName = (a) => { const [area, verb] = String(a).split("."); return AREA[area] ? `${AREA[area]} · ${VERB[verb] || verb}` : a; };

function device(ua = "") {
  if (!ua) return "未知裝置";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return br || os ? [br, os].filter(Boolean).join(" · ") : ua.slice(0, 40);
}
const FIELD = { name: "名稱", odProfile: "OpenDesign 憑證", workspace: "OpenDesign 工作區", workspaceId: "工作區編號", shared: "共用工作區", label: "名稱", username: "帳號", displayName: "顯示名稱", status: "狀態", state: "狀態", group: "群組", groups: "群組", balanceDeep: "餘額（Deep）", remark: "備註", note: "備註", notes: "備註", deep: "Deep", amount: "金額", count: "數量", code: "代碼", maxUses: "使用次數上限", expiresAt: "到期時間", peak: "尖峰倍率", offPeak: "離峰倍率", promo: "優惠群組倍率", headline: "公開文案", confirmUnlocked: "確認偏離既定值", cacheHitFree: "快取免費", welcomeDeep: "新客戶贈送", announcement: "公告", ratio: "倍率", attach: "開放渠道", priority: "優先級", weight: "權重", models: "模型", model: "模型", mapping: "模型對應", baseUrl: "上游網址", tag: "標籤", enabled: "啟用", enable: "啟用", on: "開啟", force: "強制執行", action: "操作", ids: "編號", tiers: "層級", tier: "方案", tierId: "等級", poolId: "帳號池", channelId: "渠道", channelIds: "渠道", account: "上游帳號", weeklyCredits: "每週點數", fiveHourCredits: "5 小時點數", monthlyUsd: "月費（USD）", confirmed: "已確認", archived: "已封存", autoRenew: "自動續訂", resetAnchor: "重置時間", billingStart: "開始計費", bonusCredits: "贈送點數", remainingPct: "剩餘額度（%）", paygUsd: "錢包餘額", resetCards: "重置卡", countdown: "重置倒數", windowResetsAt: "重置時間", source: "來源", usd: "金額（USD）", kind: "類型", at: "時間", userId: "客戶 ID", debit: "扣回 Deep", reverseBonus: "扣回贈送", viaStripe: "Stripe 線上退款", providerRefundId: "退款編號", startsAt: "開始時間", endsAt: "結束時間", effects: "活動效果", peakRatio: "尖峰倍率", offPeakRatio: "離峰倍率", promoRatio: "優惠群組倍率", showBadge: "顯示徽章", badge: "徽章文字", announcementZh: "中文公告", announcementEn: "英文公告", role: "權限", disabled: "停用", password: "密碼", key: "金鑰", multipliers: "成本倍率", profile: "渠道範本", defaultTier: "預設方案", concurrency: "並發上限", windowDays: "額度週期", upstreamModel: "上游模型", modelRatio: "模型倍率", completionRatio: "輸出倍率", cacheRatio: "快取倍率", costMultiplier: "成本倍率", sell: "售價", face: "牌價", input: "輸入", cache: "快取", output: "輸出", maxTokens: "輸出上限", cnyPerUsd: "人民幣匯率", internalUserIds: "內部帳號", retryTimes: "重試次數", registerEnabled: "開放註冊", rateLimit: "限流", groupLimits: "群組限流", allowIps: "允許的 IP", allow_ips: "允許的 IP", denied: "封鎖", expired_time: "到期時間", remain_quota: "剩餘額度", unlimited_quota: "不限額度", model_limits: "可用模型", templateId: "範本渠道", year: "年份", ranges: "假期區間", makeup: "調休上班日", plan: "方案", wallet: "錢包", effectiveAt: "生效時間", catalogOnly: "只公開已上線模型" };
const fieldName = (k) => FIELD[k] || k;
const val = (v) => {
  if (v == null || v === "") return "—";
  if (typeof v === "boolean") return v ? "是" : "否";
  if (Array.isArray(v)) return v.length ? v.map(val).join("、") : "（無）";
  if (typeof v === "object") { const xs = Object.entries(v).filter(([, x]) => x != null && x !== ""); return xs.length ? xs.map(([k, x]) => `${fieldName(k)}：${val(x)}`).join("；") : "（無）"; }
  if (typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:/.test(v)) return time(v);
  return String(v);
};

function target(a) {
  if (!a.target) return "—";
  const area = a.action.split(".")[0];
  const d = a.detail || {};
  const name = d.before?.username || d.before?.name || d.before?.label || d.input?.name || d.name || d.label;
  if ((area === "customer" || area === "membership") && /^\d+$/.test(a.target)) return customerLink(a.target, name || `客戶 #${a.target}`);
  if (area === "channel" && /^\d+$/.test(a.target)) return h("a", { href: "#/upstream?tab=channels" }, name || `渠道 #${a.target}`);
  if (a.action === "account.create") return name || a.target;
  if (area === "account") return h("a", { href: `#/upstream?account=${encodeURIComponent(a.target.split("/")[0])}` }, name || "上游帳號");
  if (area === "token" && /^\d+$/.test(a.target)) return name || `金鑰 #${a.target}`;
  if (area === "channel" && a.action === "channel.create") return h("a", { href: "#/upstream?tab=channels" }, a.target);
  return name || a.target;
}

function auditDrawer(a) {
  const d = a.detail || {};
  const has = d && typeof d === "object" && "input" in d && "before" in d;
  const input = (has ? d.input : d) || {};
  const changes = [];
  if (has && (d.before || d.after)) {
    for (const k of new Set([...Object.keys(d.before || {}), ...Object.keys(d.after || {})])) {
      const x = d.before?.[k], y = d.after?.[k];
      if (JSON.stringify(x) === JSON.stringify(y)) continue;
      const obj = (o) => o && typeof o === "object" && !Array.isArray(o);
      if (obj(x) && obj(y)) {
        for (const s of new Set([...Object.keys(x), ...Object.keys(y)])) if (JSON.stringify(x[s]) !== JSON.stringify(y[s])) changes.push([`${fieldName(k)} · ${fieldName(s)}`, val(x[s]), val(y[s])]);
      } else changes.push([fieldName(k), val(x), val(y)]);
    }
  }
  const fields = Object.entries(input).filter(([k, v]) => !["idempotencyKey", "error"].includes(k) && v != null && v !== "");
  dialog(actionName(a.action), h("div", { class: "stack" },
    kv([["時間", `${timeSec(a.at)} UTC+8`], ["操作人", a.operator], ["對象", target(a)], ["結果", pill(a.ok ? "成功" : "失敗", a.ok ? "ok" : "bad")], ["IP", a.ip || "—"], ["動作代碼", mono(a.action)]]),
    input.error ? banner("bad", input.error) : null,
    has ? card("變更內容", changes.length ? diffList(changes) : h("span", { class: "muted" }, "沒有偵測到欄位變更")) : null,
    fields.length ? card("送出的內容", kv(fields.map(([k, v]) => [h("span", { title: k }, fieldName(k)), h("span", { class: "wrap-any" }, val(v))]))) : null), { drawer: true });
}

export default async function (ctx) {
  const refreshMe = async () => { state.session = await api("/session"); ctx.reload(); };

  async function mine() {
    const me = state.session.operator;
    const [s, sys] = await Promise.all([api("/me/sessions"), can("owner") ? api("/system") : null]);
    const pwField = { k: "password", label: "目前密碼", type: "password", required: true, span: 2, autocomplete: "current-password" };
    const codeField = { k: "currentCode", label: "目前的兩步驗證碼", required: true, span: 2, inputmode: "numeric", autocomplete: "one-time-code" };
    const pw = () => formDialog("更改密碼", [
      { k: "current", label: "目前密碼", type: "password", required: true, span: 2, autocomplete: "current-password" },
      { k: "next", label: "新密碼", type: "password", required: true, span: 2, hint: "至少 12 個字元" },
    ], async (v) => { await act("/me/password", { body: v }); toast("密碼已更改"); ctx.reload(); }, { ok: "更改密碼" });
    const totpOn = () => formDialog(me.totp ? "更換驗證器" : "啟用兩步驗證", [pwField, me.totp && codeField], async (v) => {
      const r = await act("/me/totp/begin", { body: v });
      formDialog("綁定驗證器", [{ k: "code", label: "6 位驗證碼", required: true, span: 2, inputmode: "numeric", autocomplete: "one-time-code" }], async (x) => { await act("/me/totp/enable", { body: x }); toast("兩步驗證已啟用"); await refreshMe(); },
        { ok: "啟用", intro: h("div", { class: "stack" }, h("p", { class: "muted" }, "用驗證器 App 掃描 QR 碼，或手動輸入金鑰。"), qrSvg(r.uri), h("div", { class: "secret mono" }, r.secret), h("div", { class: "row" }, btn("複製金鑰", () => copy(r.secret), { sm: true }), h("a", { class: "btn sm", href: r.uri }, "在驗證器開啟"))) });
    }, { ok: "繼續" });
    const totpOff = () => formDialog("停用兩步驗證", [pwField, codeField], async (v) => { await act("/me/totp/disable", { body: v }); toast("兩步驗證已停用"); await refreshMe(); }, { ok: "停用", danger: true });
    const mandatory = state.session.requireTotp && can("operator");
    const yes = (b, on = "已設定", off = "未設定") => pill(b ? on : off, b ? "ok" : "warn");
    return [
      sys?.missingScopes.length ? banner("warn", h("b", {}, "閘道管理權杖缺少權限："), sys.missingScopes.join("、"), "。相關操作會被 New API 拒絕。") : null,
      h("div", { class: "grid g2" },
        card("我的帳號", kv([["帳號", me.username], ["權限", ROLE[me.role]], ["兩步驗證", pill(me.totp ? "已啟用" : "未啟用", me.totp ? "ok" : "warn")], ["本次登入到期", time(state.session.expiresAt)], ["線上寫入", state.session.writes ? "已開放" : "唯讀"],
          state.session.caps && ["發放上限", `單次 ${deep(state.session.caps.perAction)} · 每日 ${deep(state.session.caps.daily)}`]]),
        { actions: [btn("更改密碼", pw, { sm: true }), me.totp ? [btn("更換驗證器", totpOn, { sm: true }), mandatory ? null : btn("停用兩步驗證", totpOff, { sm: true, tone: "danger" })] : btn("啟用兩步驗證", totpOn, { sm: true, tone: "primary" })] }),
        sys ? card("系統狀態", kv([
          ["閘道管理權杖", yes(sys.gateway)], ["寄信金鑰", yes(sys.mail)], ["截圖辨識", yes(sys.vision)], ["加密金鑰", yes(sys.secretKey)],
          ["強制兩步驗證", yes(sys.requireTotp, "開啟", "關閉")], ["限定網域", sys.host || "未限定"],
          ["付款服務功能", sys.sidecar.map((f) => ({ refunds: "退款", group_ratio: "群組倍率", holidays: "假日", model_pricing: "模型定價", tier_ratio: "會員倍率", promo_expiry: "優惠碼到期" }[f] || f)).join("、") || "基本"],
          ["營運人員發放上限", `單次 ${deep(sys.caps.perAction)} · 每日 ${deep(sys.caps.daily)}`], ["最近備份", sys.backups[0] || "尚無"],
        ]), { actions: download("匯出設定", "/system/export") }) : null),
      sys ? card("背景工作", table([
        { t: "工作", f: (j) => j.label },
        { t: "狀態", f: (j) => (j.error ? pill(`連續失敗 ${j.failures} 次`, "bad") : pill("正常", "ok")) },
        { t: "最近成功", f: (j) => (j.lastOk ? ago(j.lastOk) : "—") },
        { t: "錯誤", f: (j) => (j.error ? h("span", { class: "neg wrap-any" }, j.error) : "—") },
      ], sys.jobs || [], { emptyText: "背景工作尚未執行", dense: true }), { flush: true }) : null,
      card("登入工作階段", table([
        { t: "裝置", f: (x) => [h("span", { title: x.userAgent }, device(x.userAgent)), sub(x.ip)] },
        { t: "登入時間", f: (x) => time(x.createdAt) }, { t: "最近活動", f: (x) => ago(x.lastSeenAt) }, { t: "", f: (x) => (x.current ? pill("目前", "accent") : null) },
      ], s.items), { flush: true, actions: btn("登出其他裝置", () => confirmRun("登出其他裝置", "其他裝置上的登入都會失效。", () => act("/me/sessions/revoke"), { done: "已登出其他裝置", after: ctx.reload }), { sm: true, disabled: s.items.length < 2 }) }),
    ];
  }

  async function operators() {
    const d = await api("/operators");
    const upd = async (o, body, msg) => { await act(`/operators/${o.id}`, { method: "PUT", body }); toast(msg); ctx.reload(); };
    const create = () => formDialog("新增營運帳號", [
      { k: "username", label: "帳號", required: true }, { k: "displayName", label: "顯示名稱" },
      { k: "role", label: "權限", type: "select", value: "viewer", options: roleOpts }, { k: "password", label: "初始密碼", type: "password", required: true, hint: "至少 12 個字元" },
    ], async (v) => { await act("/operators", { body: v }); toast("帳號已建立"); ctx.reload(); }, { ok: "建立帳號" });
    const manage = (o) => {
      const dlg = dialog(`營運帳號 · ${o.username}`, h("div", { class: "stack" },
        kv([["顯示名稱", o.displayName], ["權限", ROLE[o.role]], ["兩步驗證", o.totp ? "已啟用" : "未啟用"], ["狀態", o.disabled ? "停用" : "正常"], ["建立時間", time(o.createdAt)], ["最近登入", time(o.lastLoginAt)]]),
        h("div", { class: "row" },
          btn("編輯資料", () => { dlg.close(); formDialog(`編輯 ${o.username}`, [{ k: "displayName", label: "顯示名稱", value: o.displayName }, { k: "role", label: "權限", type: "select", value: o.role, options: roleOpts }], (v) => upd(o, v, "帳號已更新"), { review: true }); }),
          btn("重設密碼", () => { dlg.close(); formDialog(`重設 ${o.username} 的密碼`, [{ k: "password", label: "新密碼", type: "password", required: true, span: 2, hint: "至少 12 個字元。重設後此帳號會被登出。" }], (v) => upd(o, v, "密碼已重設"), { ok: "重設密碼", danger: true }); }),
          o.totp ? btn("重設兩步驗證", () => confirmRun("重設兩步驗證", `移除 ${o.username} 的兩步驗證？此帳號會被登出，並需要重新設定。`, () => act(`/operators/${o.id}`, { method: "PUT", body: { resetTotp: true } }), { danger: true, done: "已重設兩步驗證", after: () => { dlg.close(); ctx.reload(); } }), { tone: "danger" }) : null,
          o.id === state.session.operator.id ? null : btn(o.disabled ? "啟用帳號" : "停用帳號", () => confirmRun(o.disabled ? "啟用帳號" : "停用帳號", o.disabled ? `重新啟用 ${o.username}？` : `停用 ${o.username}？此帳號會立即登出且無法再登入。`, () => act(`/operators/${o.id}`, { method: "PUT", body: { disabled: !o.disabled } }), { danger: !o.disabled, done: "已更新", after: () => { dlg.close(); ctx.reload(); } }), { tone: o.disabled ? "" : "danger" }))));
    };
    return card("營運帳號", table([
      { t: "帳號", f: (o) => [h("b", {}, o.username), sub(o.displayName)] }, { t: "權限", f: (o) => pill(ROLE[o.role], o.role === "owner" ? "accent" : "") },
      { t: "兩步驗證", f: (o) => pill(o.totp ? "已啟用" : "未啟用", o.totp ? "ok" : "warn") }, { t: "狀態", f: (o) => pill(o.disabled ? "停用" : "正常", o.disabled ? "bad" : "ok") },
      { t: "最近登入", f: (o) => ago(o.lastLoginAt) },
    ], d.items, { onRow: manage }), { flush: true, sub: "與客戶帳號完全分開", actions: btn("新增帳號", create, { sm: true, tone: "primary" }) });
  }

  const list = async (path, cols, onRow, placeholder) => {
    const l = listView(ctx, { path, defaults: { q: "" }, filters: (f, set) => search(f.q, (q) => set({ q }, false), placeholder), render: (d) => table(cols, d.items, { onRow, emptyText: "沒有紀錄", dense: true }) });
    await l.load();
    return l.el;
  };
  const audit = () => list("/audit", [
    { t: "時間（UTC+8）", cls: "nowrap", f: (a) => timeSec(a.at) }, { t: "操作人", f: (a) => a.operator }, { t: "動作", f: (a) => actionName(a.action) },
    { t: "對象", f: target }, { t: "結果", f: (a) => pill(a.ok ? "成功" : "失敗", a.ok ? "ok" : "bad") }, { t: "IP", cls: "mono", hide: true, f: (a) => a.ip || "—" },
  ], auditDrawer, "搜尋操作人、動作代碼、對象");
  const newapi = () => list("/audit/newapi", [
    { t: "時間（UTC+8）", cls: "nowrap", f: (a) => timeSec(a.at) }, { t: "使用者", f: (a) => a.username || "—" }, { t: "動作", f: (a) => [a.action || a.route || a.category, a.action && a.route ? sub(a.route) : null] },
    { t: "驗證方式", hide: true, f: (a) => ({ access_token: "存取權杖", session: "登入工作階段" }[a.auth] || a.auth || "—") }, { t: "結果", f: (a) => pill(a.ok ? "成功" : "失敗", a.ok ? "ok" : "bad") }, { t: "IP", cls: "mono", hide: true, f: (a) => a.ip || "—" },
  ], (a) => dialog(a.action || a.route || "New API 紀錄", kv([["時間", timeSec(a.at)], ["使用者", a.username], ["類別", a.category], ["路徑", mono(a.route)], ["IP", a.ip], ["內容", a.content || "—"]])), "搜尋使用者、動作、路徑");

  await tabView(ctx, [["me", "我的帳號"], can("owner") && ["operators", "營運帳號"], can("operator") && ["audit", "審計紀錄"], can("operator") && ["newapi", "New API 紀錄"]], (t) => ({ me: mine, operators, audit, newapi })[t]());
}
